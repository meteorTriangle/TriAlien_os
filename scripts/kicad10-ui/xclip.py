#!/usr/bin/env python3
"""極小的 X11 剪貼簿工具（容器內沒有 xclip）：`xclip.py get` 讀出 CLIPBOARD 的文字到標準輸出；
`xclip.py set FILE` 把檔案內容放進 CLIPBOARD 並持有它直到被別的程式取代或收到 SIGTERM。只用 ctypes＋libX11。"""
import ctypes, ctypes.util, sys, time, os, signal
x = ctypes.CDLL(ctypes.util.find_library('X11') or 'libX11.so.6')
class XEvent(ctypes.Union):
    _fields_ = [('type', ctypes.c_int), ('pad', ctypes.c_long * 24)]
class SelReq(ctypes.Structure):
    _fields_ = [('type', ctypes.c_int), ('serial', ctypes.c_ulong), ('send_event', ctypes.c_int), ('display', ctypes.c_void_p), ('owner', ctypes.c_ulong), ('requestor', ctypes.c_ulong), ('selection', ctypes.c_ulong), ('target', ctypes.c_ulong), ('property', ctypes.c_ulong), ('time', ctypes.c_ulong)]
class SelNotify(ctypes.Structure):
    _fields_ = [('type', ctypes.c_int), ('serial', ctypes.c_ulong), ('send_event', ctypes.c_int), ('display', ctypes.c_void_p), ('requestor', ctypes.c_ulong), ('selection', ctypes.c_ulong), ('target', ctypes.c_ulong), ('property', ctypes.c_ulong), ('time', ctypes.c_ulong)]
x.XOpenDisplay.restype = ctypes.c_void_p
x.XOpenDisplay.argtypes = [ctypes.c_char_p]
x.XInternAtom.restype = ctypes.c_ulong
x.XInternAtom.argtypes = [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_int]
x.XDefaultRootWindow.restype = ctypes.c_ulong
x.XDefaultRootWindow.argtypes = [ctypes.c_void_p]
x.XCreateSimpleWindow.restype = ctypes.c_ulong
x.XCreateSimpleWindow.argtypes = [ctypes.c_void_p, ctypes.c_ulong] + [ctypes.c_int] * 2 + [ctypes.c_uint] * 3 + [ctypes.c_ulong] * 2
x.XSetSelectionOwner.argtypes = [ctypes.c_void_p, ctypes.c_ulong, ctypes.c_ulong, ctypes.c_ulong]
x.XConvertSelection.argtypes = [ctypes.c_void_p, ctypes.c_ulong, ctypes.c_ulong, ctypes.c_ulong, ctypes.c_ulong, ctypes.c_ulong]
x.XNextEvent.argtypes = [ctypes.c_void_p, ctypes.c_void_p]
x.XPending.argtypes = [ctypes.c_void_p]
x.XPending.restype = ctypes.c_int
x.XChangeProperty.argtypes = [ctypes.c_void_p, ctypes.c_ulong, ctypes.c_ulong, ctypes.c_ulong, ctypes.c_int, ctypes.c_int, ctypes.c_void_p, ctypes.c_int]
x.XSendEvent.argtypes = [ctypes.c_void_p, ctypes.c_ulong, ctypes.c_int, ctypes.c_long, ctypes.c_void_p]
x.XGetWindowProperty.argtypes = [ctypes.c_void_p, ctypes.c_ulong, ctypes.c_ulong, ctypes.c_long, ctypes.c_long, ctypes.c_int, ctypes.c_ulong, ctypes.POINTER(ctypes.c_ulong), ctypes.POINTER(ctypes.c_int), ctypes.POINTER(ctypes.c_ulong), ctypes.POINTER(ctypes.c_ulong), ctypes.POINTER(ctypes.POINTER(ctypes.c_ubyte))]
x.XFlush.argtypes = [ctypes.c_void_p]
d = x.XOpenDisplay(None)
atom = lambda n: x.XInternAtom(d, n.encode(), 0)
CLIP, UTF8, STR, TARGETS, PROP, XA_ATOM, XA_STRING = atom('CLIPBOARD'), atom('UTF8_STRING'), atom('STRING'), atom('TARGETS'), atom('XCLIP_OUT'), 4, 31
win = x.XCreateSimpleWindow(d, x.XDefaultRootWindow(d), 0, 0, 1, 1, 0, 0, 0)
if sys.argv[1] == 'get':
    x.XConvertSelection(d, CLIP, UTF8, PROP, win, 0)
    x.XFlush(d)
    ev = XEvent()
    for _ in range(100):
        if x.XPending(d):
            x.XNextEvent(d, ctypes.byref(ev))
            if ev.type == 31:  # SelectionNotify
                n = ctypes.cast(ctypes.byref(ev), ctypes.POINTER(SelNotify)).contents
                if n.property == 0:
                    sys.exit('empty clipboard')
                at, fmt, nitems, left = ctypes.c_ulong(), ctypes.c_int(), ctypes.c_ulong(), ctypes.c_ulong()
                data = ctypes.POINTER(ctypes.c_ubyte)()
                x.XGetWindowProperty(d, win, PROP, 0, 1 << 24, 1, 0, ctypes.byref(at), ctypes.byref(fmt), ctypes.byref(nitems), ctypes.byref(left), ctypes.byref(data))
                sys.stdout.buffer.write(bytes(data[:nitems.value]))
                sys.exit(0)
        time.sleep(0.05)
    sys.exit('timeout')
text = open(sys.argv[2], 'rb').read()
x.XSetSelectionOwner(d, CLIP, win, 0)
x.XFlush(d)
running = True
signal.signal(signal.SIGTERM, lambda *a: sys.exit(0))
ev = XEvent()
buf = ctypes.create_string_buffer(text)
while True:
    x.XNextEvent(d, ctypes.byref(ev))
    if ev.type == 30:  # SelectionRequest
        r = ctypes.cast(ctypes.byref(ev), ctypes.POINTER(SelReq)).contents
        n = SelNotify(31, 0, 1, d, r.requestor, r.selection, r.target, r.property, r.time)
        prop = r.property or r.target
        if r.target == TARGETS:
            arr = (ctypes.c_ulong * 3)(TARGETS, UTF8, STR)
            x.XChangeProperty(d, r.requestor, prop, XA_ATOM, 32, 0, arr, 3)
        elif r.target in (UTF8, STR):
            x.XChangeProperty(d, r.requestor, prop, r.target, 8, 0, buf, len(text))
        else:
            n.property = 0
        x.XSendEvent(d, r.requestor, 0, 0, ctypes.byref(n))
        x.XFlush(d)
    elif ev.type == 29:  # SelectionClear
        sys.exit(0)
