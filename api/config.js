// Entrega ao site a URL e a chave pública (anon) do Supabase, que ficam nas variáveis do Vercel.
module.exports = (req, res) => {
  const { SUPABASE_URL, SUPABASE_ANON_KEY } = process.env;
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) return res.status(500).json({ error: 'Faltam SUPABASE_URL e SUPABASE_ANON_KEY no Vercel' });
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({ url: SUPABASE_URL, key: SUPABASE_ANON_KEY });
};
