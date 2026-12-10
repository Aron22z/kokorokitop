/**
 * Tiempo real con Server-Sent Events. Cada cambio emite un evento corto
 * ("orders", "caja", "catalog", "users"); las pantallas vuelven a pedir los datos.
 */
export function createBus() {
  const clients = new Set();

  return {
    subscribe(req, res) {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.write('retry: 3000\n\n');
      res.write(`event: hello\ndata: ${JSON.stringify({ at: Date.now() })}\n\n`);
      const client = {
        res,
        hb: setInterval(() => {
          try {
            res.write(`: ping ${Date.now()}\n\n`);
          } catch {
            /* conexión cerrada */
          }
        }, 25_000),
      };
      clients.add(client);
      req.on('close', () => {
        clearInterval(client.hb);
        clients.delete(client);
      });
    },
    emit(type, data = {}) {
      const msg = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
      for (const c of clients) {
        try {
          c.res.write(msg);
        } catch {
          /* se limpia al cerrar */
        }
      }
    },
    closeAll() {
      for (const c of clients) {
        clearInterval(c.hb);
        try {
          c.res.end();
        } catch {
          /* ya cerrada */
        }
      }
      clients.clear();
    },
    get size() {
      return clients.size;
    },
  };
}
