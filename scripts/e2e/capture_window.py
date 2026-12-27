"""Fotografa só a janela do MegaView (inclusive o vídeo nativo), mesmo atrás de outras.
Uso: python -I capture_window.py <pid> <saida.png>"""
import ctypes as C
import struct
import sys
import zlib
from ctypes import wintypes as w

pid, out = int(sys.argv[1]), sys.argv[2]
user, gdi = C.windll.user32, C.windll.gdi32
user.SetProcessDpiAwarenessContext(C.c_void_p(-4))
for fn, res, args in [
    (user.GetDC, w.HDC, [w.HWND]),
    (user.PrintWindow, w.BOOL, [w.HWND, w.HDC, C.c_uint]),
    (gdi.CreateCompatibleDC, w.HDC, [w.HDC]),
    (gdi.CreateCompatibleBitmap, w.HBITMAP, [w.HDC, C.c_int, C.c_int]),
    (gdi.SelectObject, w.HGDIOBJ, [w.HDC, w.HGDIOBJ]),
    (gdi.GetDIBits, C.c_int, [w.HDC, w.HBITMAP, C.c_uint, C.c_uint, C.c_void_p, C.c_void_p, C.c_uint]),
]:
    fn.restype, fn.argtypes = res, args

found = []


@C.WINFUNCTYPE(w.BOOL, w.HWND, w.LPARAM)
def visit(hwnd, _):
    owner = w.DWORD()
    user.GetWindowThreadProcessId(w.HWND(hwnd), C.byref(owner))
    name = C.create_unicode_buffer(64)
    user.GetClassNameW(w.HWND(hwnd), name, 64)
    if owner.value == pid and name.value == "Tauri Window" and user.IsWindowVisible(w.HWND(hwnd)):
        found.append(hwnd)
    return True


user.EnumWindows(visit, 0)
if not found:
    sys.exit("janela do MegaView não encontrada")
hwnd = found[0]
rc = w.RECT()
user.GetClientRect(w.HWND(hwnd), C.byref(rc))
width, height = rc.right, rc.bottom
screen = user.GetDC(None)
dc = gdi.CreateCompatibleDC(screen)
bmp = gdi.CreateCompatibleBitmap(screen, width, height)
gdi.SelectObject(dc, bmp)
PW_CLIENTONLY, PW_RENDERFULLCONTENT = 1, 2
if not user.PrintWindow(hwnd, dc, PW_CLIENTONLY | PW_RENDERFULLCONTENT):
    sys.exit("PrintWindow falhou")
header = struct.pack("<IiiHHIIiiII", 40, width, -height, 1, 32, 0, 0, 0, 0, 0, 0)
pixels = C.create_string_buffer(width * height * 4)
gdi.GetDIBits(dc, bmp, 0, height, pixels, C.create_string_buffer(header, 64), 0)
bgra = memoryview(pixels.raw)
rgb = bytearray(width * height * 3)
rgb[0::3], rgb[1::3], rgb[2::3] = bgra[2::4], bgra[1::4], bgra[0::4]
stride = width * 3
rows = b"".join(b"\0" + rgb[y * stride : (y + 1) * stride] for y in range(height))


def chunk(kind, data):
    return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))


with open(out, "wb") as f:
    f.write(
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(rows, 1))
        + chunk(b"IEND", b"")
    )
