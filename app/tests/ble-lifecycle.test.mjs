import test from 'node:test';
import assert from 'node:assert/strict';
import { BleTransport, foregroundRecoveryFailure } from '../js/ble.js';
import { createController } from '../js/controller.js';
import { EXPECTED_HELLO, EXPECTED_PINS, NUS_SERVICE, NUS_RX, NUS_TX } from '../js/protocol.js';

function harness(cachedServices) {
  const calls = [], disconnects = [], notifications = [], lines = [], errors = [];
  let connected = [], failWrite = false, lost = 0, servicesReady = false, mtuBehavior = null;
  const device = { deviceId: 'test-bridge', name: 'SME105-DCL' };
  const BleClient = {
    initialize: async () => {},
    requestDevice: async () => device,
    disconnect: async id => { calls.push(['disconnect', id]); connected = []; servicesReady = false; },
    isBonded: async () => true,
    connect: async (id, callback) => { calls.push(['connect', id]); connected = [device]; disconnects.push(callback); },
    getServices: async () => {
      servicesReady = !!cachedServices;
      return cachedServices || [];
    },
    discoverServices: async id => { calls.push(['discover', id]); servicesReady = true; },
    startNotifications: async (id, service, characteristic, callback) => { assert.equal(servicesReady, true, 'notifications must wait for service discovery'); calls.push(['notify', id]); notifications.push(callback); },
    getMtu: async id => { calls.push(['mtu', id]); return mtuBehavior ? mtuBehavior(id) : 185; },
    getConnectedDevices: async () => connected,
    write: async (id, service, characteristic, data) => {
      calls.push(['write', new TextDecoder().decode(data)]);
      if (failWrite) throw new Error('GATT write failed');
    },
    writeWithoutResponse: async (id, service, characteristic, data) => {
      calls.push(['write-no-response', new TextDecoder().decode(data)]);
      if (failWrite) throw new Error('GATT write failed');
    },
  };
  const BridgeConnection = {
    start: async () => { calls.push(['service-start']); },
    stop: async () => { calls.push(['service-stop']); },
    setRecording: async ({ active }) => { calls.push(['recording', active]); },
  };
  const transport = new BleTransport({ onLine: line => lines.push(line), onDisconnect: () => lost++, onError: error => errors.push(error) },
    { isNative: () => true, loadNative: async () => ({ Capacitor: { isNativePlatform: () => true }, BleClient, BridgeConnection }) });
  const emit = (callback, line) => { const data = new TextEncoder().encode(line + '\n'); callback(new DataView(data.buffer)); };
  return { transport, calls, device, disconnects, notifications, lines, errors, emit, BridgeConnection,
    lose() { connected = []; }, failWrite(value) { failWrite = value; }, setMtuBehavior(fn) { mtuBehavior = fn; }, get lost() { return lost; } };
}

test('an established native BLE link retains the service and reattaches during idle and live drops', async () => {
  for (const recording of [false, true]) {
    const h = harness();
    h.BridgeConnection.recoveryPending = async () => h.calls.push(['recovery-check']);
    await h.transport.connect();
    await h.transport.setRecording(recording);
    h.disconnects[0]();
    assert.equal(h.calls.at(-1)[0], 'recovery-check');
    assert.equal(h.calls.some(([name]) => name === 'service-stop'), false);
    assert.equal((await h.transport.reconcile()).reconnected, true);
    h.emit(h.notifications[0], 'STALE');
    h.emit(h.notifications[1], 'CURRENT');
    assert.deepEqual(h.lines, ['CURRENT']);
    await h.transport.disconnect();
    const calls = h.calls.length;
    h.disconnects[1]();
    assert.deepEqual(await h.transport.reconcile(), { connected: false });
    assert.equal(h.calls.length, calls);
    assert.equal(h.calls.at(-1)[0], 'service-stop');
  }
});

test('native connect uses the discovered UART only when both required characteristics are usable', async () => {
  const rx = { uuid: NUS_RX, properties: { write: true } };
  const tx = { uuid: NUS_TX, properties: { notify: true } };
  for (const [characteristics, discoveries] of [[[rx, tx], 0], [[tx], 1], [[rx, { ...tx, properties: {} }], 1]]) {
    const h = harness([{ uuid: NUS_SERVICE.toUpperCase(), characteristics }]);
    await h.transport.connect();
    assert.equal(h.calls.filter(([call]) => call === 'discover').length, discoveries);
    assert.equal(h.notifications.length, 1);
  }
});

test('foreground reconciliation preserves an established link and its notification stream', async () => {
  const h = harness();
  await h.transport.connect();
  await h.transport.setRecording(true);
  const before = h.calls.length;
  assert.deepEqual(await h.transport.reconcile(), { connected: true, reconnected: false });
  assert.equal(h.calls.length, before, 'resume must not reconnect, stop, or replace notifications');
  h.emit(h.notifications[0], 'RX t_us=1 byte=12');
  assert.deepEqual(h.lines, ['RX t_us=1 byte=12']);
  assert.equal(h.lost, 0);
});

test('a stale native link is closed and reconnected once; old callbacks cannot clear the new link', async () => {
  const h = harness();
  await h.transport.connect();
  h.lose();
  const result = await h.transport.reconcile();
  assert.equal(result.reconnected, true);
  assert.equal(h.lost, 1);
  assert.equal(h.calls.filter(call => call[0] === 'connect').length, 2);
  h.disconnects[0]();
  h.emit(h.notifications[0], 'stale');
  h.emit(h.notifications[1], 'current');
  assert.equal(h.transport.nativeDeviceId, h.device.deviceId);
  assert.deepEqual(h.lines, ['current']);
  assert.equal(h.lost, 1);
});

test('a BLE notification stops delivering a batch when its handler invalidates the link generation', async () => {
  const h = harness();
  await h.transport.connect();
  const delivered = [];
  h.transport.handlers.onLine = line => {
    delivered.push(line);
    if (line === 'INVALIDATE') void h.transport.disconnect();
  };

  h.emit(h.notifications[0], 'INVALIDATE\nSTALE');
  await new Promise(resolve => setImmediate(resolve));

  assert.deepEqual(delivered, ['INVALIDATE']);
  assert.equal(h.transport.generation > 0, true);
});

test('write failure releases the real GATT handle and permits recovery without replaying commands', async () => {
  const h = harness();
  await h.transport.connect();
  h.failWrite(true);
  await h.transport.write('HELLO');
  assert.equal(h.transport.nativeDeviceId, null);
  assert.equal(h.errors.length, 1);
  assert.equal(h.calls.at(-1)[0], 'service-stop');
  h.failWrite(false);
  await h.transport.reconcile();
  assert.equal(h.transport.nativeDeviceId, h.device.deviceId);
  assert.deepEqual(h.calls.filter(call => call[0] === 'write'), [['write', 'HELLO\n']]);
});

test('native REBOOT uses write without response to allow the bridge to reset immediately', async () => {
  const h = harness();
  await h.transport.connect();
  await h.transport.write('REBOOT');
  assert.deepEqual(h.calls.filter(call => call[0].startsWith('write')), [
    ['write-no-response', 'REBOOT\n'],
  ]);
  assert.equal(h.errors.length, 0);
});

test('explicit disconnect disables foreground reconnection and releases recording protection', async () => {
  const h = harness();
  await h.transport.connect();
  await h.transport.disconnect();
  assert.equal(h.transport.remembered, null);
  assert.equal(h.transport.connectionWanted, false);
  const before = h.calls.length;
  assert.deepEqual(await h.transport.reconcile(), { connected: false });
  assert.equal(h.calls.length, before);
});

test('concurrent connection requests share one native connection attempt', async () => {
  const h = harness();
  const first = h.transport.connectNative(h.device);
  const second = h.transport.connectNative(h.device);
  assert.equal(first, second);
  await first;
  assert.equal(h.calls.filter(call => call[0] === 'connect').length, 1);
});

test('concurrent foreground reconciliation shares one reconnect attempt', async () => {
  const h = harness();
  await h.transport.connect();
  h.lose();

  const first = h.transport.reconcile();
  const second = h.transport.reconcile();
  assert.equal(first, second);
  const results = await Promise.all([first, second]);

  assert.equal(results[0].reconnected, true);
  assert.equal(results[1].reconnected, true);
  assert.equal(h.calls.filter(call => call[0] === 'connect').length, 2);
  assert.equal(h.lost, 1);
});

test('a restored controller link performs identity checks without arming a vehicle operation', () => {
  const sent = [];
  const controller = createController({ send: command => sent.push(command) });
  controller.onConnected('SME105-DCL');
  controller.handleLine('AUTH OK transport=BLE');
  controller.handleLine(EXPECTED_HELLO);
  controller.handleLine(EXPECTED_PINS);
  assert.deepEqual(sent, ['HELLO', 'PINS', 'STATUS']);
  assert.equal(controller.state.op, null);
});

test('an early connect/MTU completion cannot start notifications before UART service discovery', async () => {
  const h = harness();
  await h.transport.connect();
  const steps = h.calls.map(call => call[0]);
  assert.ok(steps.indexOf('connect') < steps.indexOf('discover'));
  assert.ok(steps.indexOf('discover') < steps.indexOf('notify'));
});

test('an MTU completion from a disconnected generation cannot mark BLE connected', async () => {
  const h = harness();
  let markMtuStarted;
  const mtuStarted = new Promise(resolve => { markMtuStarted = resolve; });
  let releaseMtu;
  const mtuGate = new Promise(resolve => { releaseMtu = resolve; });
  h.setMtuBehavior(async () => {
    markMtuStarted();
    await mtuGate;
    return 185;
  });

  const connecting = h.transport.connect();
  await mtuStarted;
  const generation = h.transport.generation;
  h.disconnects[0]();
  assert.equal(h.transport.generation, generation + 1);
  releaseMtu();

  await assert.rejects(connecting, /disconnected during MTU negotiation/);
  assert.equal(h.transport.nativeDeviceId, null);
  assert.equal(h.transport.device, null);
  assert.equal(h.transport.mtu, null);
});

test('browser BLE notifications and disconnection callbacks are scoped to their link generation', async () => {
  const lines = [], lost = [];
  const listeners = new Map();
  const characteristicListeners = new Map();
  const rx = { async writeValueWithResponse() {} };
  const tx = {
    addEventListener(name, listener) { characteristicListeners.set(listener, name); },
    removeEventListener(name, listener) { characteristicListeners.delete(listener); },
    async startNotifications() {},
  };
  const device = {
    name: 'browser-bridge',
    addEventListener(name, listener) { listeners.set(listener, name); },
    removeEventListener(name, listener) { listeners.delete(listener); },
    gatt: {
      connected: true,
      async connect() {
        return { async getPrimaryService() { return { async getCharacteristic(uuid) { return uuid.endsWith('0002') ? rx : tx; } }; } };
      },
      disconnect() { this.connected = false; },
    },
  };
  const transport = new BleTransport({ onLine: line => lines.push(line), onDisconnect: () => lost.push(true) }, {
    isNative: () => false,
  });

  await transport.attach(device);
  const notification = [...characteristicListeners.keys()][0];
  const disconnect = [...listeners.keys()][0];
  const data = new TextEncoder().encode('RX t_us=1 byte=12\n');
  notification({ target: { value: new DataView(data.buffer) } });
  assert.deepEqual(lines, ['RX t_us=1 byte=12']);

  await transport.disconnect();
  const generation = transport.generation;
  notification({ target: { value: new DataView(data.buffer) } });
  disconnect();
  assert.equal(transport.generation, generation);
  assert.deepEqual(lines, ['RX t_us=1 byte=12']);
  assert.equal(lost.length, 1);
});

test('turning the Bluetooth adapter off uses the same disconnect path as a GATT drop', async () => {
  let adapterCallback;
  let lost = 0;
  const device = { deviceId: 'test-bridge', name: 'SME105-DCL' };
  const BleClient = {
    initialize: async () => {},
    isEnabled: async () => true,
    requestDevice: async () => device,
    disconnect: async () => {},
    isBonded: async () => true,
    connect: async () => {},
    discoverServices: async () => {},
    startNotifications: async () => {},
    getMtu: async () => 185,
    startEnabledNotifications: async callback => { adapterCallback = callback; },
    stopEnabledNotifications: async () => {},
  };
  const transport = new BleTransport({ onLine() {}, onDisconnect() { lost += 1; } }, {
    isNative: () => true,
    loadNative: async () => ({
      Capacitor: { isNativePlatform: () => true },
      BleClient,
      BridgeConnection: { start: async () => {}, stop: async () => {}, setRecording: async () => {} },
    }),
  });
  await transport.connect();
  assert.equal(typeof adapterCallback, 'function');
  adapterCallback(false);
  assert.equal(lost, 1);
  assert.equal(transport.nativeDeviceId, null);
  assert.equal(transport.connectionWanted, true);
  adapterCallback(false);
  adapterCallback(true);
  assert.equal(lost, 1);
});

test('a pre-connect disconnect timeout or hang does not fail the new connection', async () => {
  for (const mode of ['reject', 'hang']) {
    const calls = [];
    const device = { deviceId: 'test-bridge', name: 'SME105-DCL' };
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const BleClient = {
      initialize: async () => {},
      isEnabled: async () => true,
      startEnabledNotifications: async () => {},
      requestDevice: async () => device,
      disconnect: async id => {
        calls.push(['disconnect', id]);
        if (mode === 'reject') throw new Error('Disconnection timeout.');
        await gate;
      },
      isBonded: async () => true,
      connect: async id => { calls.push(['connect', id]); },
      discoverServices: async () => {},
      startNotifications: async () => {},
      getMtu: async () => 185,
    };
    const transport = new BleTransport({ onLine() {}, onDisconnect() {} }, {
      isNative: () => true,
      preconnectDisconnectMs: 30,
      loadNative: async () => ({ Capacitor: { isNativePlatform: () => true }, BleClient, BridgeConnection: { start: async () => {}, stop: async () => {} } }),
    });
    await transport.connect();
    assert.equal(transport.nativeDeviceId, device.deviceId);
    assert.deepEqual(calls.map(call => call[0]).slice(0, 2), ['disconnect', 'connect']);
    release();
  }
});

test('Bluetooth off is reported before connect and does not mark the link connected', async () => {
  const calls = [];
  const BleClient = {
    initialize: async () => {},
    isEnabled: async () => false,
    startEnabledNotifications: async () => {},
    requestDevice: async () => { calls.push('request'); },
    connect: async () => { calls.push('connect'); },
    disconnect: async () => { calls.push('disconnect'); },
  };
  const transport = new BleTransport({ onLine() {}, onDisconnect() {} }, {
    isNative: () => true,
    loadNative: async () => ({ Capacitor: { isNativePlatform: () => true }, BleClient, BridgeConnection: { start: async () => {}, stop: async () => {} } }),
  });
  await assert.rejects(transport.connect(), /Turn it on, then tap Connect/);
  assert.deepEqual(calls, []);
  assert.equal(transport.nativeDeviceId, null);
});

test('foreground recovery says reconnecting only while a retry or live recovery is scheduled', () => {
  const failed = foregroundRecoveryFailure({ transport: 'ble', error: new Error('status unavailable'), retryScheduled: false, liveRecovery: false });
  assert.equal(failed.transportStatus, 'disconnected');
  assert.match(failed.message, /Tap Connect to try again/);
  assert.equal(failed.backgroundReconnectPreserved, false);
  assert.doesNotMatch(failed.message, /background/);
  const scheduled = foregroundRecoveryFailure({ transport: 'wifi', error: new Error('check failed'), retryScheduled: true });
  assert.equal(scheduled.transportStatus, 'reconnecting');
  assert.match(scheduled.message, /Native reconnect will continue in the background/);
  const live = foregroundRecoveryFailure({ transport: 'ble', error: new Error('check failed'), liveRecovery: true });
  assert.equal(live.transportStatus, 'reconnecting');
  assert.match(live.message, /30 seconds/);
});
