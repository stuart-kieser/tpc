import { connectDatabase } from './db';
import { createAuth } from './auth';
import { migrate } from './database/migrate';
import { createDatabase } from './database/client';
import { seed } from './seed';
import { createApp } from './app';
import { configurePush } from './services/push-config';
import { startPushDelivery } from './services/push-delivery';
export async function runtime() {
  const db = await connectDatabase();
  try {
    const push = configurePush();
    await migrate(db.pool);
    const database = createDatabase(db.pool);
    const auth = createAuth(database);
    await seed(db.pool);
    const app = createApp(db.pool, auth, database, push?.publicKey);
    const stopPush = startPushDelivery(db.pool, push);
    return {
      app,
      close: async () => {
        await stopPush();
        await db.close();
      },
    };
  } catch (e) {
    await db.close();
    throw e;
  }
}
