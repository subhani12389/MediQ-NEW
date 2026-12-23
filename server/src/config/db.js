import mongoose from 'mongoose';
import dotenv from 'dotenv';

dotenv.config();

const MONGODB_URI =
  process.env.MONGODB_URI ||
  process.env.MONGO_URI ||
  (process.env.VERCEL ? null : 'mongodb://127.0.0.1:27017/mediq');

let connectionPromise = null;
let warnedNoUri = false;

export const connectDB = async () => {
  if (mongoose.connection.readyState === 1) {
    return mongoose.connection;
  }

  if (!MONGODB_URI) {
    if (!warnedNoUri) {
      console.warn('⚠️ MONGODB_URI is not configured. Running with high-performance in-memory store.');
      warnedNoUri = true;
    }
    return null;
  }

  if (connectionPromise) {
    return connectionPromise;
  }

  connectionPromise = mongoose
    .connect(MONGODB_URI, {
      serverSelectionTimeoutMS: 3000,
      bufferCommands: false
    })
    .then((conn) => {
      console.log(`✅ MongoDB Connected: ${conn.connection.host}/${conn.connection.name}`);
      return conn.connection;
    })
    .catch((error) => {
      connectionPromise = null;
      console.warn(`⚠️ MongoDB not connected (${error.message}). Running with high-performance in-memory store.`);
      return null;
    });

  return connectionPromise;
};

export const isMongoConnected = () => mongoose.connection.readyState === 1;

export default connectDB;
