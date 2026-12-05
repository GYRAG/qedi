import { createServer } from 'node:net';
import { once } from 'node:events';
import { PORTS, URLS } from '@qedi/shared/node';
/** Test process only: reserve free ports before importing service entry points. No contract files change. */
export async function isolatePorts() {
  const sockets = [];
  for (const name of Object.keys(PORTS)) {
    const socket = createServer(); socket.listen(0, '127.0.0.1'); await once(socket, 'listening'); sockets.push(socket);
    const port = (socket.address() as { port: number }).port;
    Object.assign(PORTS, { [name]: port }); Object.assign(URLS, { [name]: `http://127.0.0.1:${port}` });
  }
  await Promise.all(sockets.map(s => new Promise<void>((ok, bad) => s.close(e => e ? bad(e) : ok()))));
}
