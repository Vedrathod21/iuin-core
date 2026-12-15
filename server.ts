import { createApp } from './src/app.js';

const PORT = 3000;
const app = createApp();

app.listen(PORT, '0.0.0.0', () => {
  console.log(`[IUIN Core] Server running at http://0.0.0.0:${PORT}`);
  console.log(`[IUIN Core] Cloud Dynasty · Phases 1–22 + UAMIE v1.0 active`);
});
