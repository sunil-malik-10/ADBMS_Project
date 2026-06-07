const ollamaHost = () => process.env.OLLAMA_HOST || 'http://localhost:11434';
const ollamaModel = () => process.env.OLLAMA_MODEL || 'qwen2.5:0.5b';

async function checkOllamaRunning() {
  try {
    const res = await fetch(`${ollamaHost()}/api/tags`);
    return res.ok;
  } catch (err) {
    return false;
  }
}

async function generateOllamaText(prompt, options = {}) {
  const system = options.system;
  const temperature = Number.isFinite(options.temperature) ? options.temperature : 0.2;
  const num_predict = Number.isFinite(options.num_predict) ? options.num_predict : 80;

  const payload = {
    model: ollamaModel(),
    prompt: String(prompt || ''),
    stream: false,
    options: { temperature, num_predict },
  };

  if (system) payload.system = String(system);

  const res = await fetch(`${ollamaHost()}/api/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    throw new Error(`Ollama HTTP ${res.status}`);
  }

  const data = await res.json();
  return data.response || '';
}

module.exports = {
  checkOllamaRunning,
  generateOllamaText,
};
