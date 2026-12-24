"""The interactive studio: a static page and a small local server for it."""

from __future__ import annotations

import webbrowser
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from importlib.resources import as_file, files

from binaural_bits.errors import BinauralError


class _Handler(SimpleHTTPRequestHandler):
    extensions_map = SimpleHTTPRequestHandler.extensions_map | {".js": "text/javascript"}

    def end_headers(self) -> None:
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, format: str, *args: object) -> None:  # noqa: A002
        """Keep the terminal quiet."""


def serve(port: int, *, open_browser: bool = True) -> None:
    """Serve the studio to this computer only, until interrupted."""
    with as_file(files(__package__) / "web") as folder:
        try:
            server = ThreadingHTTPServer(("127.0.0.1", port), partial(_Handler, directory=str(folder)))
        except OSError as error:
            raise BinauralError(f"port {port} is not available; try --port 0") from error
        with server:
            address = f"http://127.0.0.1:{server.server_address[1]}"
            print(f"Studio running at {address} (Ctrl+C to stop)", flush=True)
            if open_browser:
                webbrowser.open(address)
            try:
                server.serve_forever()
            except KeyboardInterrupt:
                print("\nStopped.")
