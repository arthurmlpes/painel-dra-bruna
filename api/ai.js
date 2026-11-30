// Função do servidor: confere o login no Supabase e pede a resposta ao Claude.
// Variáveis no Vercel: SUPABASE_URL, SUPABASE_ANON_KEY, ANTHROPIC_API_KEY (e, opcional, CLAUDE_MODEL)
module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).send('Use POST');
  const { SUPABASE_URL, SUPABASE_ANON_KEY, ANTHROPIC_API_KEY } = process.env;
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !ANTHROPIC_API_KEY) return res.status(500).send('Faltam variáveis de ambiente no Vercel.');

  // 1) Só quem está logado no painel pode usar a IA
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) return res.status(401).send('Sem login');
  const who = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { Authorization: `Bearer ${token}`, apikey: SUPABASE_ANON_KEY } });
  if (!who.ok) return res.status(401).send('Login inválido');

  // 2) Monta o pedido (texto + prints opcionais)
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  const input = String((body && body.input) || '').slice(0, 200000);
  const images = Array.isArray(body && body.images) ? body.images.slice(0, 10) : [];
  if (!input) return res.status(400).send('Pedido vazio');
  const content = [
    ...images
      .filter(i => i && typeof i.data === 'string' && /^image\/(jpeg|png|webp|gif)$/.test(i.media_type))
      .map(i => ({ type: 'image', source: { type: 'base64', media_type: i.media_type, data: i.data } })),
    { type: 'text', text: input },
  ];

  // 3) Chama o Claude
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model: process.env.CLAUDE_MODEL || 'claude-sonnet-5-5', max_tokens: 8000, messages: [{ role: 'user', content }] }),
  });
  if (r.status === 429) return res.status(429).send('Muitos pedidos');
  if (!r.ok) return res.status(502).send('Erro da IA: ' + (await r.text()).slice(0, 300));
  const j = await r.json();
  const text = (j.content || []).filter(c => c.type === 'text').map(c => c.text).join('');
  res.status(200).json({ text, truncated: j.stop_reason === 'max_tokens' });
};
