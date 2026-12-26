"""Offline map parity, frame reservation, batching and rollover checks."""
import subprocess
import tempfile
import unittest
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
import decode_live_pids as decoder


class DashContract(unittest.TestCase):
    def test_actual_firmware_lookup_matches_offline_decoder(self):
        src = """
#include <cstdio>
#include <cassert>
#define IRAM_ATTR
#define DRAM_ATTR
#include "dash_map.h"
int main() {
    for (int frame=0;frame<16;frame++)
        printf("%u %u %u\\n",dashPid(frame,0),dashPid(frame,1),dashPid(frame,2));
    assert(dashPid(1,3)==0 && dashPid(16,0)==0);
    assert(!dashBatchReady(4,6000,0,3542));
    assert(!dashBatchReady(10,13550,0,13542));
    assert(dashBatchReady(10,14000,0,13542));
    assert(dashBatchReady(12,13542,0,13542));
    assert(dashBatchReady(4,8000,0,3542));
    assert(!dashBatchReady(3,10,0xfffffff0,0xfffffffe));
    assert(dashBatchReady(10,13000,0xfffffc00,12900));
}
"""
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "check"
            subprocess.run(["g++","-std=c++17","-I",str(ROOT / "firmware/sme105_usb_bridge"),
                            "-x","c++","-","-o",str(out)],input=src,text=True,check=True)
            lines = subprocess.check_output([str(out)],text=True).splitlines()
        rows = tuple(tuple(map(int,line.split())) for line in lines)
        self.assertEqual(rows, decoder.DASH_MAP)
        self.assertEqual(rows[0], (0,0,0))
        self.assertTrue(all(x[:2] == (1,24) for x in rows[1:]))
        self.assertEqual(decoder.select_pid_set("EVENT read_armed variant=DASH valid_ms=15000"),
                         ((0,1,24,39,14,16,17), True))
