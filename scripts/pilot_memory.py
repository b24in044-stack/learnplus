"""Sample combined Windows application working sets during a local workload."""

from contextlib import contextmanager
import ctypes
from ctypes import wintypes
import subprocess
from threading import Event, Thread


class MemoryCounters(ctypes.Structure):
    _fields_ = [("size", wintypes.DWORD), ("faults", wintypes.DWORD)] + [
        (name, ctypes.c_size_t)
        for name in ("peak", "current", "peak_paged", "paged", "peak_nonpaged",
                     "nonpaged", "pagefile", "peak_pagefile")
    ]


def working_set_sampler(process_ids):
    roots = ",".join(str(int(pid)) for pid in process_ids)
    command = (f"$ids = @({roots}); $processes = Get-CimInstance Win32_Process; "
               "1..2 | ForEach-Object { $ids += @($processes | "
               "Where-Object { $_.ParentProcessId -in $ids } | Select-Object -ExpandProperty ProcessId) }; "
               "$ids | Sort-Object -Unique")
    identifiers = subprocess.check_output(
        ["powershell.exe", "-NoProfile", "-Command", command], text=True, timeout=15,
    ).split()
    kernel = ctypes.WinDLL("kernel32")
    kernel.OpenProcess.argtypes = (wintypes.DWORD, wintypes.BOOL, wintypes.DWORD)
    kernel.OpenProcess.restype = wintypes.HANDLE
    kernel.CloseHandle.argtypes = (wintypes.HANDLE,)
    memory = ctypes.WinDLL("psapi").GetProcessMemoryInfo
    memory.argtypes = (wintypes.HANDLE, ctypes.POINTER(MemoryCounters), wintypes.DWORD)

    @contextmanager
    def watch(label):
        done = Event()
        peak = 0
        handles = [kernel.OpenProcess(0x0410, False, int(pid)) for pid in identifiers]
        handles = [handle for handle in handles if handle]

        def sample():
            nonlocal peak
            while not done.is_set():
                total = 0
                for handle in handles:
                    counters = MemoryCounters()
                    counters.size = ctypes.sizeof(counters)
                    if memory(handle, ctypes.byref(counters), counters.size):
                        total += counters.current
                peak = max(peak, total)
                done.wait(0.1)

        worker = Thread(target=sample, daemon=True)
        worker.start()
        try:
            yield
        finally:
            done.set()
            worker.join()
            for handle in handles:
                kernel.CloseHandle(handle)
            print(f"{label}: sampled combined working-set peak {peak / 1048576:.1f} MiB", flush=True)

    return watch
