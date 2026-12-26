/** Authenticated Nordic UART transport for browser Web Bluetooth and native Android. */
import { chunkBytes, createLineBuffer, encodeCommand, NUS_RX, NUS_SERVICE, NUS_TX } from "./protocol.js";


function nativeAndroid() {
  return typeof window !== "undefined" && !!window.Capacitor?.isNativePlatform?.();
}

export function bluetoothAvailable() {
  return (typeof navigator !== "undefined" && !!navigator.bluetooth) || nativeAndroid();
}

/** Foreground recovery must not claim a background retry that was never scheduled. */
export function foregroundRecoveryFailure({ transport = "ble", error, retryScheduled = false, liveRecovery = false } = {}) {
  const label = transport === "wifi" ? "Wi-Fi" : "Bluetooth";
  const detail = error?.message || String(error || "recovery failed");
  if (liveRecovery) {
    return {
      transportStatus: "reconnecting",
      message: "Live data link interrupted; reconnect within 30 seconds to resume the session.",
      backgroundReconnectPreserved: !!retryScheduled,
    };
  }
  if (retryScheduled) {
    return {
      transportStatus: "reconnecting",
      message: `${label} recovery check failed: ${detail}. Native reconnect will continue in the background.`,
      backgroundReconnectPreserved: true,
    };
  }
  return {
    transportStatus: "disconnected",
    message: `${label} recovery check failed: ${detail}. Tap Connect to try again.`,
    backgroundReconnectPreserved: false,
  };
}

async function uartServicesReady(client, id) {
  if (!client.getServices) return false;
  const services = await client.getServices(id).catch(() => []);
  const chars = services?.find(s => s.uuid?.toLowerCase() === NUS_SERVICE)?.characteristics || [];
  return chars.some(c => c.uuid?.toLowerCase() === NUS_RX && c.properties?.write) &&
    chars.some(c => c.uuid?.toLowerCase() === NUS_TX && c.properties?.notify);
}

function boundedDisconnect(client, deviceId, timeoutMs) {
  if (!client || !deviceId || typeof client.disconnect !== "function") return Promise.resolve();
  let timer;
  const attempt = Promise.resolve().then(() => client.disconnect(deviceId)).then(() => {}, () => {});
  const timeout = new Promise(resolve => { timer = setTimeout(resolve, timeoutMs); });
  return Promise.race([attempt, timeout]).finally(() => clearTimeout(timer));
}

export class BleTransport {
  constructor(handlers, { loadNative = () => import("../vendor/native-bridge.js"), isNative = nativeAndroid, preconnectDisconnectMs = 2000 } = {}) {
    this.loadNative = loadNative;
    this.isNative = isNative;
    this.preconnectDisconnectMs = preconnectDisconnectMs;
    this.adapterWatching = false;
    this.nativeBleClient = null;
    this.nativeConnection = null;
    this.nativeInitialized = null;
    this.generation = 0;
    this.connecting = null;
    this.reconciling = null;
    this.remembered = null;
    try { this.remembered = JSON.parse(globalThis.localStorage?.getItem("sme105-bridge-device") || "null"); } catch {}
    if (typeof this.remembered?.deviceId !== "string") this.remembered = null;
    this.connectionWanted = !!this.remembered;
    this.handlers = handlers;
    this.device = null;
    this.rx = null;
    this.tx = null;
    this.backgroundLink = false;
    this.recording = false;
    this.nativeDeviceId = null;
    this.buffer = createLineBuffer();
    this.decoder = new TextDecoder();
    this.queue = Promise.resolve();
    this.notificationListener = null;
    this.gattDisconnectListener = null;
    this.mtu = null;
  }

  releaseNativeLink(generation, deviceId) {
    if (this.generation !== generation || this.nativeDeviceId !== deviceId) return false;
    this.nativeDeviceId = null;
    this.device = null;
    this.mtu = null;
    this.generation += 1;
    this.handlers.onDisconnect?.();
    this.scheduleNativeRecovery();
    return true;
  }

  scheduleNativeRecovery() {
    if (this.backgroundLink && this.connectionWanted) {
      void this.nativeConnection.recoveryPending().catch(error => this.handlers.onError?.(error));
    } else {
      void this.nativeConnection?.stop?.().catch(() => {});
    }
  }

  noteAdapterEnabled(enabled) {
    if (enabled) return;
    if (this.nativeDeviceId) {
      this.releaseNativeLink(this.generation, this.nativeDeviceId);
      return;
    }
    if (this.connecting) this.generation += 1;
  }

  async watchAdapter(BleClient) {
    if (this.adapterWatching || typeof BleClient.startEnabledNotifications !== "function") return;
    this.adapterWatching = true;
    try {
      await BleClient.startEnabledNotifications(enabled => this.noteAdapterEnabled(enabled));
    } catch (error) {
      this.adapterWatching = false;
      throw error;
    }
  }

  connect() {
    if (this.connecting) return this.connecting;
    if (this.isNative()) return this.connectNative();
    if (typeof navigator === "undefined" || !navigator.bluetooth) {
      return Promise.reject(new Error("Bluetooth is unavailable. Use the installed Android app or Chrome on Android."));
    }
    const generation = ++this.generation;
    const attempt = this.openBrowser(generation);
    const tracked = attempt.finally(() => {
      if (this.connecting === tracked) this.connecting = null;
    });
    this.connecting = tracked;
    return tracked;
  }

  async openBrowser(generation) {
    const device = await navigator.bluetooth.requestDevice({ filters: [{ services: [NUS_SERVICE] }] });
    if (generation !== this.generation) throw new Error("Bluetooth connection superseded");
    return this.attach(device, generation);
  }

  remember(device) {
    this.remembered = device;
    try {
      if (device) globalThis.localStorage?.setItem("sme105-bridge-device", JSON.stringify(device));
      else globalThis.localStorage?.removeItem("sme105-bridge-device");
    } catch {}
  }

  forgetRememberedDevice() {
    if (this.connecting || this.nativeDeviceId || this.device?.gatt?.connected) {
      throw new Error("Disconnect the active Bluetooth bridge before choosing a different device.");
    }
    this.remember(null);
    this.connectionWanted = false;
  }

  connectNative(device = this.remembered) {
    if (this.connecting) return this.connecting;
    this.connectionWanted = true;
    const attempt = this.openNative(device);
    const tracked = attempt.finally(() => {
      if (this.connecting === tracked) this.connecting = null;
    });
    this.connecting = tracked;
    return tracked;
  }

  async openNative(knownDevice) {
    const generation = ++this.generation;
    this.mtu = null;
    let BleClient;
    let BridgeConnection;
    let device;
    try {
      const native = await this.loadNative();
      if (generation !== this.generation) throw new Error("Bluetooth connection superseded");
      const { Capacitor } = native;
      BleClient = native.BleClient;
      BridgeConnection = native.BridgeConnection;
      if (!Capacitor.isNativePlatform()) throw new Error("Native Bluetooth is only available in the installed Android app.");
      this.nativeBleClient = BleClient;
      this.nativeConnection = BridgeConnection;
      if (!this.nativeInitialized) this.nativeInitialized = BleClient.initialize({ androidNeverForLocation: true });
      await this.nativeInitialized;
      if (generation !== this.generation) throw new Error("Bluetooth connection superseded");
      await this.watchAdapter(BleClient);
      if (generation !== this.generation) throw new Error("Bluetooth connection superseded");
      if (typeof BleClient.isEnabled === "function" && !(await BleClient.isEnabled())) {
        throw new Error("Bluetooth is turned off. Turn it on, then tap Connect.");
      }
      if (generation !== this.generation) throw new Error("Bluetooth connection superseded");
      // The chooser must not offer unrelated nearby GATT devices. A stale
      // remembered ID can be explicitly cleared from Settings without
      // deleting recordings or other bridge credentials.
      device = knownDevice || await BleClient.requestDevice({
        services: [NUS_SERVICE], namePrefix: "SME105", optionalServices: [NUS_SERVICE],
      });
      if (generation !== this.generation) throw new Error("Bluetooth connection superseded");
      // Clear a stale OS/plugin GATT handle before attaching again. This is a
      // transport disconnect, never an ECU command or firmware reset. The
      // plugin can reject or hang ("Disconnection timeout") when the radio
      // is already off; that must not block the new connection.
      await boundedDisconnect(BleClient, device.deviceId, this.preconnectDisconnectMs);
      if (generation !== this.generation) throw new Error("Bluetooth connection superseded");
      if (!(await BleClient.isBonded(device.deviceId))) await BleClient.createBond(device.deviceId);
      if (generation !== this.generation) throw new Error("Bluetooth connection superseded");
      await BridgeConnection.start({ deviceId: device.deviceId });
      if (generation !== this.generation) throw new Error("Bluetooth connection superseded");
      this.nativeDeviceId = device.deviceId;
      this.device = { name: device.name || "SME105-DCL bridge" };
      this.buffer = createLineBuffer();
      this.decoder = new TextDecoder();
      this.queue = Promise.resolve();
      await BleClient.connect(device.deviceId, () => {
        this.releaseNativeLink(generation, device.deviceId);
      });
      // Native connect normally discovers services. An early Android MTU
      // callback can resolve it before the UART endpoints are available.
      if (this.generation !== generation) throw new Error("Bluetooth disconnected during connection setup");
      const uartReady = await uartServicesReady(BleClient, device.deviceId);
      if (this.generation !== generation) throw new Error("Bluetooth disconnected during connection setup");
      if (!uartReady) await BleClient.discoverServices(device.deviceId);
      if (this.generation !== generation) throw new Error("Bluetooth disconnected during connection setup");
      await BleClient.startNotifications(device.deviceId, NUS_SERVICE, NUS_TX, (value) => {
        if (this.generation !== generation || this.nativeDeviceId !== device.deviceId) return;
        const bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
        for (const line of this.buffer.push(this.decoder.decode(bytes, { stream: true }))) {
          if (this.generation !== generation || this.nativeDeviceId !== device.deviceId) return;
          this.handlers.onLine(line);
        }
      });
      if (this.generation !== generation) throw new Error("Bluetooth disconnected during notification setup");
      const mtu = await BleClient.getMtu(device.deviceId).catch(() => null);
      if (this.generation !== generation || this.nativeDeviceId !== device.deviceId) {
        throw new Error("Bluetooth disconnected during MTU negotiation");
      }
      this.mtu = mtu;
      this.backgroundLink = typeof BridgeConnection.recoveryPending === "function";
      this.updatePriority(this.recording);
      this.remember({ deviceId: device.deviceId, name: this.device.name });
      return { name: this.device.name, mtu };
    } catch (error) {
      if (this.generation === generation) {
        this.nativeDeviceId = null;
        this.device = null;
        this.generation += 1;
        this.nativeInitialized = null;
        if (device && BleClient) await boundedDisconnect(BleClient, device.deviceId, this.preconnectDisconnectMs);
        if (!this.backgroundLink) await BridgeConnection?.stop?.().catch(() => {});
      }
      const reason = error?.message || String(error);
      if (/denied|permission/i.test(reason)) throw new Error(`Bluetooth permission is required to connect. Allow Nearby devices, then retry. (${reason})`);
      throw error;
    }
  }

  reconcile() {
    if (this.reconciling) return this.reconciling;
    const attempt = this.reconcileNative();
    const tracked = attempt.finally(() => {
      if (this.reconciling === tracked) this.reconciling = null;
    });
    this.reconciling = tracked;
    return tracked;
  }

  async reconcileNative() {
    if (!this.isNative() || !this.connectionWanted || !this.remembered) return { connected: false };
    if (this.connecting) {
      try { return { connected: true, reconnected: true, device: await this.connecting }; }
      catch { return { connected: false }; }
    }
    const generation = this.generation;
    const deviceId = this.nativeDeviceId;
    const { BleClient } = await this.loadNative();
    if (generation !== this.generation) {
      if (this.connecting) {
        try { return { connected: true, reconnected: true, device: await this.connecting }; }
        catch { return { connected: false }; }
      }
      return this.nativeDeviceId ? { connected: true, reconnected: false } : { connected: false };
    }
    if (deviceId) {
      const devices = await BleClient.getConnectedDevices([NUS_SERVICE]);
      if (generation !== this.generation) {
        if (this.connecting) {
          try { return { connected: true, reconnected: true, device: await this.connecting }; }
          catch { return { connected: false }; }
        }
        return this.nativeDeviceId ? { connected: true, reconnected: false } : { connected: false };
      }
      if (devices.some(device => device.deviceId === deviceId)) return { connected: true, reconnected: false };
      this.nativeDeviceId = null;
      this.device = null;
      this.mtu = null;
      this.generation += 1;
      this.handlers.onDisconnect?.();
      if (this.backgroundLink) this.scheduleNativeRecovery();
    }
    return { connected: true, reconnected: true, device: await this.connectNative(this.remembered) };
  }

  // Optional Android GATT hint. Never block a capture or a stop on it.
  updatePriority(active) {
    const client = this.nativeBleClient, id = this.nativeDeviceId;
    if (!id || !client?.requestConnectionPriority) return;
    try {
      // Android CONNECTION_PRIORITY_HIGH / BALANCED.
      void Promise.resolve(client.requestConnectionPriority(id, active ? 1 : 0)).catch(() => {});
    } catch { /* A rejected priority hint does not mean the link dropped. */ }
  }

  async setRecording(active) {
    if (!!this.recording !== !!active) this.updatePriority(active);
    this.recording = active;
    if (this.nativeConnection && (this.nativeDeviceId || !active)) {
      await this.nativeConnection.setRecording({ active, connected: !!this.nativeDeviceId });
      if (!active && !this.backgroundLink && !this.nativeDeviceId && !this.connecting) await this.nativeConnection.stop();
    }
  }

  async discardNative(keepService = false) {
    const deviceId = this.nativeDeviceId;
    this.nativeDeviceId = null;
    this.device = null;
    this.mtu = null;
    this.generation += 1;
    if (deviceId) await boundedDisconnect(this.nativeBleClient, deviceId, this.preconnectDisconnectMs);
    if (!keepService) await this.nativeConnection?.stop().catch(() => {});
  }

  async attach(device, generation = ++this.generation) {
    if (generation !== this.generation) throw new Error("Bluetooth connection superseded");
    this.removeBrowserListeners();
    this.device = device;
    this.mtu = null;
    this.buffer = createLineBuffer();
    this.decoder = new TextDecoder();
    const onDisconnect = () => {
      if (generation !== this.generation || this.device !== device) return;
      this.removeBrowserListeners();
      this.device = null;
      this.rx = null;
      this.tx = null;
      this.generation += 1;
      this.handlers.onDisconnect?.();
    };
    this.gattDisconnectListener = onDisconnect;
    device.addEventListener("gattserverdisconnected", onDisconnect);

    try {
      const server = await device.gatt.connect();
      this.assertBrowserGeneration(generation, device);
      const service = await server.getPrimaryService(NUS_SERVICE);
      this.assertBrowserGeneration(generation, device);
      const rx = await service.getCharacteristic(NUS_RX);
      this.assertBrowserGeneration(generation, device);
      const tx = await service.getCharacteristic(NUS_TX);
      this.assertBrowserGeneration(generation, device);
      this.rx = rx;
      this.tx = tx;
      const onValue = event => {
        if (generation !== this.generation || this.device !== device || this.tx !== tx) return;
        const view = event.target.value;
        const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
        for (const line of this.buffer.push(this.decoder.decode(bytes, { stream: true }))) {
          if (generation !== this.generation || this.device !== device || this.tx !== tx) return;
          this.handlers.onLine(line);
        }
      };
      this.notificationListener = onValue;
      tx.addEventListener("characteristicvaluechanged", onValue);
      await tx.startNotifications();
      this.assertBrowserGeneration(generation, device);
      return device;
    } catch (error) {
      if (generation === this.generation && this.device === device) {
        this.removeBrowserListeners();
        this.device = null;
        this.rx = null;
        this.tx = null;
        this.generation += 1;
        if (device.gatt?.connected) device.gatt.disconnect();
      }
      throw error;
    }
  }

  assertBrowserGeneration(generation, device) {
    if (generation !== this.generation || this.device !== device) {
      throw new Error("Bluetooth connection superseded");
    }
  }

  removeBrowserListeners() {
    if (this.tx && this.notificationListener) {
      this.tx.removeEventListener("characteristicvaluechanged", this.notificationListener);
    }
    if (this.device && this.gattDisconnectListener) {
      this.device.removeEventListener("gattserverdisconnected", this.gattDisconnectListener);
    }
    this.notificationListener = null;
    this.gattDisconnectListener = null;
  }

  write(command) {
    const chunks = chunkBytes(encodeCommand(command));
    const reboot = String(command).trim() === "REBOOT";
    if (this.nativeDeviceId) {
      const deviceId = this.nativeDeviceId;
      const generation = this.generation;
      const writeChunk = reboot && typeof this.nativeBleClient.writeWithoutResponse === "function"
        ? this.nativeBleClient.writeWithoutResponse.bind(this.nativeBleClient)
        : this.nativeBleClient.write.bind(this.nativeBleClient);
      this.queue = this.queue.then(async () => {
        for (const chunk of chunks) {
          if (this.generation !== generation || this.nativeDeviceId !== deviceId) return;
          // The bridge resets as soon as REBOOT is parsed. Do not wait for a
          // GATT write acknowledgement that can be lost with that reset.
          await writeChunk(deviceId, NUS_SERVICE, NUS_RX,
            new DataView(chunk.buffer, chunk.byteOffset, chunk.byteLength));
          if (this.generation !== generation || this.nativeDeviceId !== deviceId) return;
        }
      }).catch(async (error) => {
        if (this.generation !== generation) return;
        await this.discardNative(this.backgroundLink);
        this.handlers.onError?.(error);
        if (this.backgroundLink) this.scheduleNativeRecovery();
      });
      return this.queue;
    }
    if (!this.rx) return Promise.reject(new Error("not connected"));
    const rx = this.rx;
    const generation = this.generation;
    const device = this.device;
    this.queue = this.queue.then(async () => {
      for (const chunk of chunks) {
        if (this.generation !== generation || this.device !== device || this.rx !== rx) return;
        if (reboot && typeof rx.writeValueWithoutResponse === "function") await rx.writeValueWithoutResponse(chunk);
        else await rx.writeValueWithResponse(chunk);
        if (this.generation !== generation || this.device !== device || this.rx !== rx) return;
      }
    }).catch((error) => {
      if (this.generation === generation) this.handlers.onError?.(error);
    });
    return this.queue;
  }

  async disconnect({ forget = true } = {}) {
    this.connectionWanted = false;
    this.backgroundLink = false;
    if (this.recording) await this.setRecording(false);
    if (forget) this.remember(null);
    this.generation += 1;
    if (this.nativeDeviceId || this.nativeConnection) {
      await this.discardNative();
      this.handlers.onDisconnect?.();
      return;
    }
    const device = this.device;
    this.removeBrowserListeners();
    this.device = null;
    this.rx = null;
    this.tx = null;
    this.mtu = null;
    if (device?.gatt?.connected) device.gatt.disconnect();
    this.handlers.onDisconnect?.();
  }
}
