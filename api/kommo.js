// Resposta automática da Kommo (WhatsApp e Instagram) + atualização do painel.
//
// Como funciona:
// 1) O Salesbot da Kommo chama esta função (passo "Assistente Dra. Bruna") com a mensagem do cliente.
// 2) Respondemos "recebido" na hora (a Kommo exige resposta em até 2 segundos).
// 3) Em seguida: lemos a ficha e o histórico no Supabase, pedimos a resposta ao Claude,
//    atualizamos a ficha/agenda do painel e devolvemos o texto para a Kommo enviar ao cliente.
//
// Variáveis no Vercel (nunca no código):
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (chave secreta, só no Vercel), ANTHROPIC_API_KEY,
//   KOMMO_CLIENT_SECRET (chave secreta da integração privada), KOMMO_TOKEN (token de longa duração).
const crypto = require('crypto');
let waitUntil = null;
try { ({ waitUntil } = require('@vercel/functions')); } catch (e) { waitUntil = null; }

const STAGES = ['novo', 'triagem', 'agendado', 'consulta', 'contrato', 'assinado', 'negociacao', 'judicial', 'encerrado', 'perdido'];
// Depois da consulta, quem conversa é a doutora: a IA fica quieta.
const SEM_IA = ['consulta', 'contrato', 'assinado', 'negociacao', 'judicial', 'encerrado'];
const REG = ['Não informado', 'CLT', 'Sem carteira', 'PJ / MEI', 'Servidor estatutário', 'Empregado público (CLT)', 'Temporário / terceirizado', 'Outro'];
const CAMPOS = ['nome', 'regime', 'situacao', 'saida', 'empresa', 'idade', 'cidade', 'funcao', 'tempo', 'salario', 'resumo', 'direitos', 'etapa', 'proximo'];

const env = (k) => process.env[k] || '';
const b64url = (buf) => Buffer.from(buf).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');

function jwtValido(token, secret) {
  if (!token || !secret) return false;
  const p = String(token).split('.');
  if (p.length !== 3) return false;
  const sig = b64url(crypto.createHmac('sha256', secret).update(p[0] + '.' + p[1]).digest());
  const a = Buffer.from(sig), b = Buffer.from(p[2]);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
  try {
    const pl = JSON.parse(Buffer.from(p[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString());
    if (pl.exp && Date.now() / 1000 > pl.exp + 60) return false;
  } catch (e) { return false; }
  return true;
}

// ---------- Supabase (com a chave secreta, só no servidor) ----------
function sbHeaders(extra) {
  const k = env('SUPABASE_SERVICE_ROLE_KEY');
  const h = { apikey: k, 'content-type': 'application/json', ...extra };
  if (k.startsWith('eyJ')) h.Authorization = 'Bearer ' + k;
  return h;
}
async function sbGet(path) {
  const r = await fetch(env('SUPABASE_URL') + '/rest/v1/' + path, { headers: sbHeaders() });
  if (!r.ok) throw new Error('Supabase ' + r.status + ' ' + (await r.text()).slice(0, 200));
  return r.json();
}
async function sbUpsert(table, row) {
  const r = await fetch(env('SUPABASE_URL') + '/rest/v1/' + table, {
    method: 'POST', headers: sbHeaders({ Prefer: 'resolution=merge-duplicates,return=minimal' }), body: JSON.stringify(row),
  });
  if (!r.ok) throw new Error('Supabase ' + r.status + ' ' + (await r.text()).slice(0, 200));
}
async function sbDelete(table, id) {
  await fetch(env('SUPABASE_URL') + '/rest/v1/' + table + '?id=eq.' + encodeURIComponent(id), { method: 'DELETE', headers: sbHeaders() });
}

// ---------- Kommo ----------
async function kommoContato(base, id) {
  if (!id || !/^\d+$/.test(String(id)) || !env('KOMMO_TOKEN')) return {};
  try {
    const r = await fetch(`${base}/api/v4/contacts/${id}`, { headers: { Authorization: 'Bearer ' + env('KOMMO_TOKEN') } });
    if (!r.ok) return {};
    const c = await r.json();
    const tel = (c.custom_fields_values || []).find((f) => f.field_code === 'PHONE');
    return { nome: c.name || '', telefone: tel && tel.values && tel.values[0] ? String(tel.values[0].value) : '' };
  } catch (e) { return {}; }
}
async function continuar(returnUrl, data) {
  const r = await fetch(returnUrl, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + env('KOMMO_TOKEN'), 'content-type': 'application/json' },
    body: JSON.stringify({ data }),
  });
  if (!r.ok) console.error('Kommo continue', r.status, (await r.text()).slice(0, 300));
}

// ---------- Claude ----------
async function claude(texto) {
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': env('ANTHROPIC_API_KEY'), 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model: env('CLAUDE_MODEL') || 'claude-sonnet-5-5', max_tokens: 2000, messages: [{ role: 'user', content: texto }] }),
  });
  if (!r.ok) throw new Error('Claude ' + r.status + ' ' + (await r.text()).slice(0, 200));
  const j = await r.json();
  const t = (j.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
  return JSON.parse(t.replace(/^[^{]*/, '').replace(/[^}]*$/, ''));
}

const ymdSP = (d) => new Date(d.getTime() - 3 * 3600e3).toISOString().slice(0, 10); // horário de Brasília

async function processar(body, base) {
  const d = body.data || {};
  const leadId = String(d.lead_id || '').trim();
  const msg = String(d.message || '').trim();
  if (!msg) return { status: 'skip', resposta: '' };

  // 1) Ficha do cliente (procura pelo lead da Kommo)
  let row = null;
  if (leadId && /^\d+$/.test(leadId)) {
    const rows = await sbGet(`clients?select=id,data&data->>kommoLeadId=eq.${leadId}&limit=1`);
    row = rows[0] || null;
  }
  const agora = Date.now();
  let c = row ? { ...row.data } : null;
  const id = row ? row.id : crypto.randomUUID();
  if (!c) {
    const k = await kommoContato(base, d.contact_id);
    const nome = (d.nome && !/^\{\{/.test(d.nome) ? d.nome : '') || k.nome || 'Novo contato';
    c = { nome, contato: k.telefone || '', canal: k.telefone ? 'WhatsApp' : 'Instagram', etapa: 'novo', regime: 'Não informado', createdAt: agora, kommoLeadId: leadId, historico: [] };
  }
  const hist = Array.isArray(c.historico) ? c.historico : [];
  hist.push({ em: agora, lado: 'cliente', origem: 'Kommo', texto: msg });

  // 2) IA pausada? (a doutora assumiu a conversa, ou o caso já passou da consulta)
  if (c.iaPausada || SEM_IA.includes(c.etapa)) {
    c.historico = hist.slice(-200); c.aguardando = 'escritorio'; c.updatedAt = agora;
    await sbUpsert('clients', { id, data: c, updated_at: new Date().toISOString() });
    return { status: 'skip', resposta: '' };
  }

  // 3) Contexto: roteiro do escritório, horários livres e conversa
  const [cfg, livresRows] = await Promise.all([
    sbGet('settings?select=data&key=eq.bot').catch(() => []),
    sbGet('events?select=id,data&data->>tipo=eq.livre').catch(() => []),
  ]);
  const roteiro = (cfg[0] && cfg[0].data && cfg[0].data.prompt) || 'Você é a assistente virtual do escritório de uma advogada trabalhista. Responda curto, acolha, entenda o caso e leve a pessoa a agendar a consulta gratuita. Honorários: o padrão é 30% do valor da ação, só em caso de vitória; não fale de nenhum outro valor.';
  const hoje = ymdSP(new Date());
  const livres = livresRows.map((r) => ({ id: r.id, ...r.data })).filter((e) => e.data >= hoje)
    .sort((a, b) => (a.data + a.inicio).localeCompare(b.data + b.inicio)).slice(0, 6);
  const ficha = Object.fromEntries(CAMPOS.map((f) => [f, c[f] || '']));
  const conversa = hist.slice(-30).map((h) => (h.lado === 'cliente' ? 'Cliente: ' : 'Escritório: ') + h.texto).join('\n');

  const pedido = `${roteiro}

---
TAREFA AGORA: escreva a PRÓXIMA mensagem do escritório para este cliente. Ela será enviada automaticamente pelo ${c.canal || 'WhatsApp'}. Hoje é ${hoje}.
Horários livres para consulta: ${livres.map((e) => e.data.split('-').reverse().join('/') + ' às ' + e.inicio).join('; ') || 'não informados (pergunte dia e turno de preferência e diga que a equipe confirma o horário)'}.
Ficha atual do cliente: ${JSON.stringify(ficha)}
Conversa (a última mensagem é a do cliente que precisa de resposta):
"""
${conversa}
"""
Regras extras desta tarefa:
- Se o cliente escolher claramente um dos horários livres listados, confirme o horário e preencha "agendar".
- Se o cliente pedir para falar com a doutora, estiver muito abalado, falar de prazo urgente (ex.: audiência marcada) ou o assunto não for trabalhista, responda com acolhimento, diga que a ${'doutora'} vai falar com ele e marque "pausar": true.
Responda SOMENTE com JSON válido neste formato:
{"resposta":"texto pronto para enviar","ficha":{"nome":"","regime":"um de: ${REG.join(' | ')}","situacao":"trabalhando | saiu | ","saida":"AAAA-MM-DD ou vazio","empresa":"","idade":"","cidade":"","funcao":"","tempo":"","salario":"","resumo":"1-2 frases","direitos":"direitos possíveis em poucas linhas","etapa":"um de: ${STAGES.join(' | ')}","proximo":"próximo passo curto"},"agendar":{"data":"AAAA-MM-DD","inicio":"HH:MM"} ou null,"pausar":false,"alerta":"aviso interno para a doutora ou vazio"}
Deixe vazio o campo que a conversa não informa.`;

  const out = await claude(pedido);
  const f = out.ficha || {};
  CAMPOS.forEach((k) => {
    if (!f[k]) return;
    if (k === 'regime' && !REG.includes(f[k])) return;
    if (k === 'etapa' && !STAGES.includes(f[k])) return;
    c[k] = f[k];
  });
  if (out.alerta) c.alerta = String(out.alerta).slice(0, 500);
  if (out.pausar) { c.iaPausada = true; c.aguardando = 'escritorio'; c.alerta = c.alerta || 'O cliente pediu para falar com a doutora.'; }

  // 4) Agendamento num horário livre
  const ag = out.agendar;
  if (ag && ag.data && ag.inicio) {
    const slot = livres.find((e) => e.data === ag.data && e.inicio === ag.inicio);
    if (slot) {
      const ev = { tipo: 'consulta', data: slot.data, inicio: slot.inicio, fim: slot.fim || '', titulo: 'Consulta — ' + (c.nome || 'cliente'), local: slot.local || '', obs: 'Agendada pela assistente virtual', clienteId: id, createdAt: agora, updatedAt: agora };
      await sbUpsert('events', { id: crypto.randomUUID(), data: ev, updated_at: new Date().toISOString() });
      await sbDelete('events', slot.id);
      c.etapa = 'agendado';
      c.proximo = 'Consulta em ' + slot.data.split('-').reverse().join('/') + ' às ' + slot.inicio;
    }
  }

  const resposta = String(out.resposta || '').trim();
  if (resposta) { hist.push({ em: agora + 1, lado: 'escritorio', origem: 'IA', texto: resposta }); c.aguardando = c.iaPausada ? 'escritorio' : 'cliente'; }
  c.historico = hist.slice(-200); c.kommoLeadId = c.kommoLeadId || leadId; c.ultimaIA = agora; c.updatedAt = agora;
  await sbUpsert('clients', { id, data: c, updated_at: new Date().toISOString() });
  return resposta ? { status: 'ok', resposta } : { status: 'skip', resposta: '' };
}

module.exports = async (req, res) => {
  // GET: diagnóstico rápido (não mostra nenhuma chave)
  if (req.method === 'GET') {
    const faltam = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'ANTHROPIC_API_KEY', 'KOMMO_CLIENT_SECRET', 'KOMMO_TOKEN'].filter((k) => !env(k));
    return res.status(200).json({ ok: faltam.length === 0, faltam });
  }
  if (req.method !== 'POST') return res.status(405).send('Use POST');

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = Object.fromEntries(new URLSearchParams(body)); } }
  body = body || {};
  if (typeof body.data === 'string') { try { body.data = JSON.parse(body.data); } catch (e) { /* mantém */ } }

  if (!jwtValido(body.token, env('KOMMO_CLIENT_SECRET'))) return res.status(401).send('Token inválido');
  let base;
  try {
    const u = new URL(body.return_url);
    if (!/\.kommo\.com$/.test(u.hostname) || !/^\/api\/v4\/(salesbot|marketingbot)\/\d+\/continue\/\d+$/.test(u.pathname)) throw new Error();
    base = u.origin;
  } catch (e) { return res.status(400).send('return_url inválida'); }

  const tarefa = (async () => {
    let r;
    try { r = await processar(body, base); }
    catch (e) { console.error(e); r = { status: 'skip', resposta: '', erro: 'falha' }; }
    await continuar(body.return_url, r);
  })();

  if (waitUntil) { waitUntil(tarefa); return res.status(200).json({ ok: true }); }
  await tarefa; // sem waitUntil: processa antes de responder
  return res.status(200).json({ ok: true });
};
