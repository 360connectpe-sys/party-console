"""Local TLS WebSocket fixture for browser automation."""
import asyncio
import ssl
import sys

from websockets.asyncio.server import serve


async def relay(socket):
    async for message in socket:
        if message.startswith("PC0|"):
            await socket.send(message)
            # Force a single dropout to exercise automatic reconnect.
            if not relay.dropped:
                relay.dropped = True
                await socket.close(1012, "Prueba de reconexión")
                return
        else:
            for peer in socket.server.connections.copy():
                if peer != socket:
                    await peer.send(message)


relay.dropped = False


async def main():
    tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    tls.load_cert_chain(sys.argv[1], sys.argv[2])
    async with serve(relay, "127.0.0.1", 0, ssl=tls) as server:
        print(server.sockets[0].getsockname()[1], flush=True)
        await server.serve_forever()


asyncio.run(main())
