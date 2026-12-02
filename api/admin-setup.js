// Rota temporária: cria/garante o acesso de administrador para os dois e-mails abaixo.
// Roda apenas no deploy de preview (protegido pela Vercel) e não deve ir para o main.
const ADMINS = ['arthurmlpes@gmail.com', 'brunamontenegro.adv@gmail.com'];
const SITE = 'https://painel-dra-bruna.vercel.app';

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST' });
  const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) return res.status(500).json({ error: 'Faltam variáveis do Supabase' });

  const headers = { apikey: SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`, 'Content-Type': 'application/json' };
  const call = async (path, init = {}) => {
    const r = await fetch(SUPABASE_URL + path, { ...init, headers: { ...headers, ...(init.headers || {}) } });
    const text = await r.text();
    let body; try { body = text ? JSON.parse(text) : null; } catch { body = text; }
    return { ok: r.ok, status: r.status, body };
  };
  const redirect = `redirect_to=${encodeURIComponent(SITE)}`;

  const membros = await call('/rest/v1/membros', {
    method: 'POST',
    headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' },
    body: JSON.stringify(ADMINS.map(email => ({ email }))),
  });

  const list = await call('/auth/v1/admin/users?per_page=1000');
  const users = (list.body && list.body.users) || [];

  const results = [];
  for (const email of ADMINS) {
    const existing = users.find(u => (u.email || '').toLowerCase() === email);
    const out = { email, existed: !!existing };

    if (existing && !existing.email_confirmed_at) {
      const c = await call(`/auth/v1/admin/users/${existing.id}`, { method: 'PUT', body: JSON.stringify({ email_confirm: true }) });
      out.confirmed = c.ok;
    }

    const type = existing ? 'recovery' : 'invite';
    const sent = existing
      ? await call(`/auth/v1/recover?${redirect}`, { method: 'POST', body: JSON.stringify({ email }) })
      : await call(`/auth/v1/invite?${redirect}`, { method: 'POST', body: JSON.stringify({ email }) });
    out.emailSent = sent.ok;

    if (!sent.ok) {
      out.emailError = sent.body && (sent.body.msg || sent.body.message || sent.body.error_description || sent.body.error);
      const link = await call('/auth/v1/admin/generate_link', {
        method: 'POST',
        body: JSON.stringify({ type, email, redirect_to: SITE }),
      });
      out.link = link.body && (link.body.action_link || (link.body.properties && link.body.properties.action_link));
      if (!out.link) out.linkError = link.body;
    }
    results.push(out);
  }

  const check = await call(`/rest/v1/membros?select=email`);
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({ membrosInsert: membros.status, membros: check.body, usersFound: users.length, results });
};
