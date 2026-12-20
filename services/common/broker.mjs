import amqp from 'amqplib';
import { env } from './runtime.mjs';
import { transaction } from './db.mjs';

const events = 'tricehsk.events';
const dead = 'tricehsk.dead';

async function deadline(promise, ms, onTimeout) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => { onTimeout(); reject(new Error('RabbitMQ confirm timeout')); }, ms);
    })]);
  } finally { clearTimeout(timer); }
}

export function broker(db, name, bindings, handler) {
  let connection, publisher, consumer, working = false, stopping = false;
  const queue = 'tricehsk.' + name;
  const retry = queue + '.retry';
  const maxRetries = 4;

  async function publish(exchange, route, data, options = {}) {
    const channel = publisher;
    await deadline(new Promise((resolve, reject) => {
      channel.publish(exchange, route, data, { persistent: true, contentType:'application/json', ...options },
        error => error ? reject(error) : resolve());
    }), 1800, () => connection?.close().catch(() => {}));
  }

  async function attach() {
    const socket = await amqp.connect(env('AMQP_URL'), { timeout: 2500 });
    connection = socket;
    socket.on('error', error => console.error(name, 'RabbitMQ', error.message));
    socket.on('close', () => { if (connection === socket) connection = publisher = consumer = null; });
    publisher = await socket.createConfirmChannel();
    publisher.on('error', error => console.error(name, 'RabbitMQ publisher', error.message));
    await publisher.assertExchange(events, 'topic', { durable: true });
    await publisher.assertExchange(dead, 'direct', { durable: true });
    if (!bindings.length) return;

    const channel = await socket.createChannel();
    consumer = channel;
    channel.on('error', error => console.error(name, 'RabbitMQ consumer', error.message));
    await channel.assertQueue(queue, { durable: true });
    await channel.assertQueue(queue + '.dead', { durable: true });
    await channel.bindQueue(queue + '.dead', dead, queue);
    await channel.assertQueue(retry, { durable: true, arguments: {
      'x-dead-letter-exchange': '', 'x-dead-letter-routing-key': queue, 'x-message-ttl': 800
    } });
    for (const topic of bindings) await channel.bindQueue(queue, events, topic);
    await channel.prefetch(1);
    await channel.consume(queue, async message => {
      if (!message) return;
      const headers = message.properties.headers ?? {};
      const topic = headers.topic ?? message.fields.routingKey;
      const retries = Number(headers.retries ?? 0);
      try {
        await handler(topic, JSON.parse(message.content));
        channel.ack(message);
      } catch (error) {
        console.error(name, topic, error.code ?? error.message);
        try {
          const terminal = retries >= maxRetries || error instanceof SyntaxError ||
            (error.status >= 400 && error.status < 500 && error.status !== 429);
          await publish(terminal ? dead : '', terminal ? queue : retry, message.content, {
            headers: { topic, retries: retries + 1, ...(terminal ? { reason: String(error.code ?? error.name) } : {}) }
          });
          channel.ack(message);
        } catch { if (consumer === channel) channel.nack(message, false, true); }
      }
    });
  }

  async function tick() {
    if (working || stopping) return;
    working = true;
    try {
      if (!connection) await attach();
      await transaction(db, async client => {
        const { rows: [row] } = await client.query("SELECT * FROM outbox WHERE sent_at IS NULL AND next_at <= now() ORDER BY next_at LIMIT 1 FOR UPDATE SKIP LOCKED");
        if (!row) return;
        try {
          await publish(events, row.topic, Buffer.from(JSON.stringify(row.data)), { messageId: row.id });
          await client.query('UPDATE outbox SET sent_at=now() WHERE id=$1', [row.id]);
        } catch {
          const delay = Math.min(30, 2 ** Math.min(row.tries, 5));
          await client.query("UPDATE outbox SET tries=tries+1,next_at=now()+$2::int*interval '1 second' WHERE id=$1", [row.id, delay]);
        }
      });
    } catch (error) {
      console.error(name, 'broker tick', error.message);
      const active = connection;
      connection = publisher = consumer = null;
      await active?.close().catch(() => {});
    } finally { working = false; }
  }

  const timer = setInterval(tick, 400);
  void tick();
  return { ready() { if (!publisher || (bindings.length && !consumer)) throw new Error('Broker not ready'); },
    async close() { stopping = true; clearInterval(timer); await connection?.close().catch(() => {}); } };
}
