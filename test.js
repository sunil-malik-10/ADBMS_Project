require('dotenv').config();

const { checkOllamaRunning, generateOllamaText } = require('./backend/services/ollamaService');

(async () => {
  const ok = await checkOllamaRunning();
  if (!ok) {
    throw new Error('Ollama is not reachable. Start it with: ollama serve');
  }
  const text = await generateOllamaText('Reply with only: ShipTrack AI working');
  console.log(String(text || '').trim());
})().catch((err) => {
  console.error('AI test failed:', err?.message || String(err));
  process.exitCode = 1;
});