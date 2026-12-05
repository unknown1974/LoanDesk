import mongoose from 'mongoose';
import { env } from './env.js';

export async function connectDatabase() {
  mongoose.set('strictQuery', true);
  mongoose.set('bufferCommands', false);
  mongoose.set('transactionAsyncLocalStorage', true);
  await mongoose.connect(env.mongoUri, { serverSelectionTimeoutMS: 8000, connectTimeoutMS: 8000, maxPoolSize: 10 });
  const hello = await mongoose.connection.db.admin().command({ hello: 1 });
  transactions = Boolean(hello.setName || hello.msg === 'isdbgrid');
  // Unique indexes must exist before concurrent instances start accepting writes.
  await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
  console.log('MongoDB connected');
}

let transactions = false;

// On Atlas all queries in the callback share a session, including billing and audit writes.
export function loanWrite(work) {
  return transactions ? mongoose.connection.transaction(work) : work(null);
}
