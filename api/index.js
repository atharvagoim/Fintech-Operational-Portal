// The only Vercel Function: every /api/* request is rewritten here (vercel.json).
import { createServerApp } from '../apps/api/src/serverApp.js';

export default createServerApp();
