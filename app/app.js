/* ORC Scoring v2 — Campeonato → Prova (com inscritos) → Regatas */
'use strict';
const E = window.ORC;
const COLS = ['champs', 'events', 'races', 'boats', 'classes', 'clubs', 'skippers'];
const S = { loaded: {}, canEdit: false, ctx: null, group: 'GERAL', raceGroup: 'GERAL', evGroup: 'GERAL', fleetTab: 'champ', edit: null, catalog: null };
COLS.forEach(c => { S[c] = {}; });
let DB = null, ASSETS = null, SAMPLE = null, DOWN = null;
// STATIC: site público (GitHub Pages), fora do Claude — lê data/db.json, só leitura.
const SITE_URL = 'https://nunomavsilva.github.io/orc-scoring/'; // endereço do site público (mudar aqui se passar a domínio próprio)
const STATIC = !(window.claude && typeof window.claude.use === 'function');
const CODES = ['FIN', 'DNF', 'DNS', 'RET', 'OCS', 'BFD', 'UFD', 'DSQ', 'DNE'];
const DEFAULT_RULES = { discards: [{ upTo: 3, n: 0 }, { upTo: 8, n: 1 }, { upTo: 999, n: 2 }], divLimits: { A: 9.9, B: 8.8 }, groups: ['A', 'B', 'C', 'SB'], classGroups: [] };
const $ = s => document.querySelector(s);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt4 = v => v == null || v === '' ? '—' : Number(v).toFixed(4).replace('.', ',');
const fmt1 = v => v == null || v === '' ? '—' : Number(v).toFixed(1).replace('.', ',');
const ptsF = p => (p % 1 ? p.toFixed(1) : String(p)).replace('.', ',');
// hora normalizada hh:mm:ss (aceita 16.49.00, 16h49, 16:49::00…); devolve o texto original se não for uma hora válida
const cleanTime = t => { const x = E.secs(t); return x == null ? t : [Math.floor(x / 3600), Math.floor(x % 3600 / 60), x % 60].map(n => String(n).padStart(2, '0')).join(':'); };
const today = () => new Date().toISOString().slice(0, 10);
const dPT = d => d ? d.split('-').reverse().join('/') : '';
const slug = s => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || ('x' + Date.now());
const norm = s => String(s || '').toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Z0-9]/g, '');
const byName = (a, b) => (a[1].name || '').localeCompare(b[1].name || '');
const uniqueId = (col, base) => { let id = base, i = 2; while (S[col][id]) id = base + '-' + i++; return id; };
const clone = o => JSON.parse(JSON.stringify(o));

// Mensagens no canto superior direito, sempre por cima de janelas abertas (camada "top layer" via popover).
function toast(msg) {
  document.querySelectorAll('.toast').forEach(x => x.remove());
  const t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status'); t.textContent = msg;
  const dlg = $('#dlg');
  if (typeof t.showPopover === 'function') { t.popover = 'manual'; document.body.appendChild(t); t.showPopover(); }
  else (dlg && dlg.open ? dlg : document.body).appendChild(t);
  setTimeout(() => t.remove(), 3200);
}
function dbState() { return { boats: S.boats, classes: S.classes }; }

/* ---------- modelo ---------- */
const sortRaces = list => list.sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
// regata com os inscritos da prova (para os pontos de penalização = inscritos + 1, RRS A5.2)
function withEnt(id, r) { const ev = S.events[r.event] || {}; return Object.assign({ id }, r, { entrants: (ev.entries || []).slice(), ratingDate: ev.dateFrom && ev.dateFrom < r.date ? ev.dateFrom : r.date, frozen: ev.frozen || null }); }
/* Prova fechada (resultados publicados): certificados congelados em event.frozen e edição bloqueada. */
const isLocked = eid => !!(S.events[eid] && S.events[eid].locked);
const canEditEv = eid => S.canEdit && !isLocked(eid);
function lockedMsg() { toast('Prova fechada: resultados publicados não podem ser alterados. Use "Reabrir prova" se for mesmo necessário.'); }
function eventRaces(eid) { return sortRaces(Object.entries(S.races).filter(([, r]) => r.event === eid).map(([id, r]) => withEnt(id, r))); }
function champEvents(cid) { return Object.entries(S.events).filter(([, e]) => e.champ === cid).sort((a, b) => (a[1].dateFrom || '').localeCompare(b[1].dateFrom || '')); }
function champRaces(cid) { return sortRaces(champEvents(cid).flatMap(([eid]) => eventRaces(eid))); }
function champEntries(cid) { return [...new Set(champEvents(cid).flatMap(([, e]) => e.entries || []))]; }
function rulesOfEvent(ev) { return ev && ev.champ && S.champs[ev.champ] ? S.champs[ev.champ] : Object.assign({}, DEFAULT_RULES, ev || {}); }
function rulesOfRace(r) { return rulesOfEvent(S.events[r.event]); }
function ctxKind() { return S.ctx ? S.ctx[0] : null; }
function ctxId() { return S.ctx ? S.ctx.slice(2) : null; }
function ctxRules() { return S.champs[ctxId()]; }
function ctxEvents() { return champEvents(ctxId()); }
/* ORC Open (opção do campeonato): barcos sem certificado ORC próprio válido para o ano do evento
   (copiado, derivado, manual, teste, ou de outro ano) saem das divisões ORC e vão para o grupo ORC Open. */
const VALID_ORC_KINDS = ['orc', 'classe'];
function hasValidOrc(b, rules) {
  const day = (rules && rules.dateFrom) || today(), year = day.slice(0, 4);
  const c = E.certAt(b, (rules && rules.dateTo) || day, dbState());
  return !!c && VALID_ORC_KINDS.includes(c.kind || 'orc') && String(c.from || '').slice(0, 4) === year;
}
function isOpen(b, rules) { rules = rules || ctxRules(); return !!(rules && rules.openGroup) && !hasValidOrc(b, rules); }
function divOf(b, rules) { rules = rules || ctxRules(); return isOpen(b, rules) ? 'OPEN' : E.divisionOf(b, (rules && rules.dateTo) || '', dbState(), rules); } // divisão pelos certificados em vigor no fim do campeonato
/* Grupos de classificação do campeonato. Subclasses (divisões, A+B+C, ORC Open, monotipias) só abrem
   com pelo menos rules.minBoats barcos inscritos no campeonato; as que não abrem não são publicadas. */
function allGroupsOf(rules) {
  // ordem: Class. Geral · (Geral ORC) · Cruzeiros · Sportboats · ORC Open · Div. A/B/C · monotipias
  const g = [{ k: 'GERAL', t: 'Class. Geral' }], divs = (rules && rules.groups) || DEFAULT_RULES.groups;
  if (rules && rules.openGroup) g.push({ k: 'ORC', t: 'Geral ORC' });
  if (rules && rules.abcGroup) g.push({ k: 'ABC', t: 'Geral ORC Cruzeiros', sub: true });
  if (divs.includes('SB')) g.push({ k: 'DIV:SB', t: 'Geral ORC Sportboats', sub: true });
  if (rules && rules.openGroup) g.push({ k: 'OPEN', t: 'Geral ORC Open', sub: true });
  divs.filter(d => d !== 'SB').forEach(d => g.push({ k: 'DIV:' + d, t: 'Div. ' + d, sub: true }));
  ((rules && rules.classGroups) || []).forEach(cl => S.classes[cl] && g.push({ k: 'CLS:' + cl, t: modelCase(S.classes[cl].name), sub: true }));
  return g;
}
function champBoatsOf(rules) {
  const cid = Object.keys(S.champs).find(k => S.champs[k] === rules); if (!cid) return null;
  return [...new Set(champEvents(cid).flatMap(([, e]) => e.entries || []))].filter(b => S.boats[b]);
}
function groupCount(k, rules, boats) { const f = groupFilter(k, rules); return boats.filter(b => !f || f(S.boats[b])).length; }
function closedGroupsOf(rules) {
  const min = Number(rules && rules.minBoats) || 0, boats = min > 1 && champBoatsOf(rules);
  if (!boats) return [];
  return allGroupsOf(rules).filter(g => g.sub).map(g => Object.assign({ n: groupCount(g.k, rules, boats) }, g)).filter(g => g.n < min);
}
function groupsOf(rules) {
  const closed = new Set(closedGroupsOf(rules).map(g => g.k));
  return allGroupsOf(rules).filter(g => !closed.has(g.k));
}
function closedNote(rules) {
  const c = closedGroupsOf(rules); if (!c.length || !S.canEdit) return '';
  return `<div class="small muted" style="margin:4px 0">Subclasses não abertas (mínimo ${Number(rules.minBoats)} barcos), não publicadas: ${c.map(g => esc(g.t) + ' (' + g.n + ')').join(' · ')}</div>`;
}
function groupFilter(k, rules) {
  if (k === 'GERAL') return null;
  if (k.startsWith('DIV:')) { const d = k.slice(4); return b => divOf(b, rules) === d; }
  if (k === 'ABC') return b => ['A', 'B', 'C'].includes(divOf(b, rules));
  if (k.startsWith('CLS:')) { const c = k.slice(4); return b => b.classRef === c; }
  if (k === 'OPEN') return b => isOpen(b, rules);
  if (k === 'ORC') return b => !isOpen(b, rules);
  return null;
}
const clubShort = id => (S.clubs[id] && (S.clubs[id].short || S.clubs[id].name)) || '';
// nome da regata é opcional (prova de regata única): sem nome mostra o nome da prova
const raceTitle = r => (r && r.name) || ((S.events[r && r.event] || {}).name) || 'Regata';
const skipperName = id => (S.skippers[id] && S.skippers[id].name) || '';
// skipper de um barco numa prova: o da prova (event.skippers[boatId]) se existir, senão o habitual do barco
function skipperIn(boatId, eid) { const ev = eid && S.events[eid]; return (ev && ev.skippers && ev.skippers[boatId]) || (S.boats[boatId] || {}).skipperId || ''; }
// numa classificação com várias regatas: o da prova mais recente em que o barco tem skipper próprio
function skipperForRaces(boatId, races) {
  for (const r of [...(races || [])].reverse()) { const ev = S.events[r.event]; if (ev && ev.skippers && ev.skippers[boatId]) return ev.skippers[boatId]; }
  return (S.boats[boatId] || {}).skipperId || '';
}
/* Ícone do clube: logótipo (imagem guardada no clube) ou, se não houver, quadrado com as iniciais numa cor fixa. */
function clubInitials(c) {
  const s = (c.short || c.name || '').trim(), caps = s.replace(/[^A-ZÀ-Ý]/g, '');
  if (caps.length >= 2) return caps.slice(0, 3);
  return s.split(/\s+/).filter(w => w.length > 2).map(w => w[0]).join('').toUpperCase().slice(0, 3) || s.slice(0, 2).toUpperCase();
}
function clubIcon(clubId, big) {
  const c = S.clubs[clubId]; if (!c) return '';
  const cls = 'clogo' + (big ? ' big' : ''), t = esc(c.name || c.short || '');
  if (c.logo) return `<img class="${cls}" src="${esc(c.logo)}" alt="" title="${t}">`;
  let h = 0; for (const ch of String(clubId)) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return `<span class="${cls} mono" style="background:hsl(${h} 55% 38%)" title="${t}" aria-hidden="true">${esc(clubInitials(c))}</span>`;
}
// reduz a imagem escolhida a um ícone PNG (96 px, com transparência) guardado como data URL
async function logoDataUrl(file) {
  const img = await createImageBitmap(file), k = Math.min(1, 96 / Math.max(img.width, img.height));
  const cv = document.createElement('canvas'); cv.width = Math.max(1, Math.round(img.width * k)); cv.height = Math.max(1, Math.round(img.height * k));
  cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
  return cv.toDataURL('image/png');
}
/* Nome do barco em MAIÚSCULAS; modelo com a 1.ª letra de cada palavra em maiúscula
   (mantém siglas como OD, GL, JOD e palavras com números como FB35, X-35, 36i, 40R) */
const MODEL_CAPS = ['OD', 'GL', 'JOD', 'DS', 'RS', 'CR', 'SB', 'ORC', 'II', 'III', 'IV', 'XL', 'LX', 'GT', 'SE', 'MK', 'IRC'];
function modelCase(t) {
  return String(t || '').trim().replace(/\s+/g, ' ').split(' ').map(w => {
    if (/\d/.test(w)) return w === w.toLowerCase() ? w.toUpperCase().replace(/(\d)([A-Z])$/, (m, d, l) => d + l.toLowerCase()) : w;
    if (MODEL_CAPS.includes(w.toUpperCase())) return w.toUpperCase();
    return w.split('-').map(x => x ? x[0].toLocaleUpperCase('pt-PT') + x.slice(1).toLocaleLowerCase('pt-PT') : x).join('-');
  }).join(' ');
}
// patrocinador: aparece a seguir ao nome ("NOME | Patrocinador") sem alterar o nome do barco (pesquisa de certificados usa só o nome)
const boatLabel = b => !b ? '' : b.name + (b.sponsor ? ' | ' + b.sponsor : '');
const boatLabelId = (id, fb) => S.boats[id] ? boatLabel(S.boats[id]) : (fb || id);
const boatNameHTML = (b, fb) => esc(b && b.name ? b.name : fb || '') + (b && b.sponsor ? `<span class="spons"> | ${esc(b.sponsor)}</span>` : '');
const boatCase = n => String(n || '').trim().replace(/\s+/g, ' ').toLocaleUpperCase('pt-PT');
function boatSub(b) { return [b.sail, modelCase(b.type), clubShort(b.clubId)].filter(Boolean).join(' · '); }
function divChip(b, rules) { const d = divOf(b, rules); return `<span class="chip div-${esc(d)}">${d === 'OPEN' ? 'Open' : esc(d)}</span>`; }
function evDates(e) { return e.dateFrom && e.dateTo && e.dateTo !== e.dateFrom ? `${dPT(e.dateFrom)} a ${dPT(e.dateTo)}` : dPT(e.dateFrom); }

/* ---------- arranque / dados ---------- */
async function init() {
  window.addEventListener('hashchange', () => { render(); window.scrollTo({ top: 0 }); });
  $('#dlgX').onclick = () => $('#dlg').close();
  $('#ctxSel').onchange = e => {
    const v = e.target.value;
    if (v === '__newC') { e.target.value = S.ctx || ''; return openChampForm(null); }
    if (v === '__newE') { e.target.value = S.ctx || ''; return S.ctx ? openEventForm(null, ctxId()) : null; }
    if (v === '__set') { e.target.value = S.ctx || ''; return S.ctx ? openChampForm(ctxId()) : null; }
    S.ctx = v; try { localStorage.setItem('ctx', v); } catch (_) {}
    pickCtx();
    S.group = 'GERAL'; location.hash = 'classificacao'; render();
  };
  document.addEventListener('click', onClick);
  render();
  const timer = setTimeout(() => { if (!S.ready) $('#view').innerHTML = '<div class="warn">Não foi possível ligar à base de dados ainda. Verifique a ligação; os dados aparecem assim que houver resposta.</div>'; }, 10000);
  if (STATIC) { const nf = document.querySelector('#nav a[data-r="frota"]'); if (nf && nf.lastChild) nf.lastChild.textContent = 'Inscritos'; return loadStatic(timer); }
  try { DB = await window.claude.use('db'); } catch (_) { DB = null; }
  if (!DB) { clearTimeout(timer); $('#view').innerHTML = '<div class="warn">Esta vista não tem acesso à base de dados. Abra a app em claude.ai com sessão iniciada.</div>'; return; }
  const user = await window.claude.use('user').catch(() => null);
  S.canEdit = user ? !!(await Promise.resolve(user.canEdit()).catch(() => false)) : false;
  COLS.forEach(col => DB.collection(col).onSnapshot(snap => {
    const o = {}; snap.docs.forEach(d => { o[d.id] = d.data(); });
    S[col] = o; S.loaded[col] = true;
    if (COLS.every(c => S.loaded[c])) { S.ready = true; clearTimeout(timer); }
    if (S.ready) { pickCtx(); if (!S.edit) render(); }
  }, err => { clearTimeout(timer); $('#view').innerHTML = `<div class="warn">Erro ao ler dados (${esc(err.code)}).</div>`; }));
  window.claude.use('assets').then(a => { ASSETS = a; }).catch(() => {});
  window.claude.use('sample').then(s => { SAMPLE = s; }).catch(() => {});
  window.claude.use('downloads').then(d => { DOWN = d; }).catch(() => {});
}
async function loadStatic(timer) {
  try {
    const data = await fetch('data/db.json', { cache: 'no-cache' }).then(r => { if (!r.ok) throw new Error(r.status); return r.json(); });
    COLS.forEach(col => { S[col] = data[col] || {}; S.loaded[col] = true; });
    S.exportedAt = data.exportedAt || null; S.ready = true; clearTimeout(timer); pickCtx(); render();
  } catch (e) { clearTimeout(timer); $('#view').innerHTML = `<div class="warn">Não foi possível carregar os resultados (${esc(e.message)}).</div>`; }
}
function downloadFile(filename, data, type) {
  const url = URL.createObjectURL(new Blob([data], { type: type || 'text/html' }));
  const a = document.createElement('a'); a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const updatedNote = () => STATIC && S.exportedAt ? ` · Atualizado a ${dPT(S.exportedAt.slice(0, 10))} às ${new Date(S.exportedAt).toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Lisbon' })}.` : '';
function ctxLabel() { const sel = $('#ctxSel'), o = sel && sel.options[sel.selectedIndex]; if ($('#ctxLabel')) $('#ctxLabel').textContent = o ? o.textContent : '—'; }
function pickCtx() {
  const champs = Object.entries(S.champs).sort((a, b) => (b[1].dateFrom || b[1].season || '').localeCompare(a[1].dateFrom || a[1].season || ''));
  const valid = v => v && v[0] === 'c' && S.champs[v.slice(2)];
  let saved = null; try { saved = localStorage.getItem('ctx'); } catch (_) {}
  // link partilhado com ?c=<campeonato> abre esse campeonato
  let qp = null; try { qp = new URLSearchParams(location.search).get('c'); } catch (_) {}
  if (!S.ctxFromUrl && qp && S.champs[qp]) { S.ctx = 'c:' + qp; S.ctxFromUrl = true; }
  if (!valid(S.ctx)) S.ctx = valid(saved) ? saved : champs[0] ? 'c:' + champs[0][0] : null;
  const opt = (v, t) => `<option value="${esc(v)}" ${v === S.ctx ? 'selected' : ''}>${esc(t)}</option>`;
  $('#ctxSel').innerHTML = champs.map(([id, c]) => opt('c:' + id, c.name)).join('')
    + (S.canEdit ? `<option value="__newC">+ Criar campeonato</option><option value="__newE" ${S.ctx ? '' : 'disabled'}>+ Nova prova${S.ctx ? ' neste campeonato' : ' (escolha um campeonato)'}</option><option value="__set" ${S.ctx ? '' : 'disabled'}>⚙ Definições do campeonato</option>` : '');
  if (!S.ctx) $('#ctxSel').insertAdjacentHTML('afterbegin', '<option value="" selected>—</option>');
  ctxLabel();
  const c = S.ctx ? S.champs[ctxId()] : null;
  $('#clubName').textContent = c ? (S.clubs[c.clubId] || {}).name || '' : '';
}
async function save(col, id, data) {
  if (!S.canEdit) { toast('Só os editores podem alterar dados.'); return false; }
  try { await DB.doc(col + '/' + id).set(clone(data)); S[col][id] = clone(data); return true; }
  catch (e) { toast('Não gravou: ' + (e.code || e.message)); return false; }
}
async function del(col, id) { try { await DB.doc(col + '/' + id).delete(); delete S[col][id]; return true; } catch (e) { toast('Não apagou: ' + (e.code || e.message)); return false; } }

/* ---------- router ---------- */
function route() { return (location.hash || '#classificacao').slice(1); }
function render() {
  const r = route();
  const tab = r.startsWith('race-') || r.startsWith('prova-') || r === 'regatas' || r === 'provas' ? 'regatas' : r.startsWith('boat-') || r === 'frota' ? 'frota' : 'classificacao';
  document.querySelectorAll('#nav a').forEach(a => a.classList.toggle('on', a.dataset.r === tab));
  if (!S.ready) return;
  const v = $('#view');
  // ao redesenhar a mesma página, manter a posição das barras de filtros (separadores) e da página
  const same = S.lastRoute === r, keep = same ? [...v.querySelectorAll('.tabs')].map(t => t.scrollLeft) : [], y = window.scrollY;
  S.lastRoute = r;
  if (r.startsWith('race-')) v.innerHTML = viewRace(r.slice(5));
  else if (r.startsWith('prova-')) v.innerHTML = viewEvent(r.slice(6));
  else if (r.startsWith('boat-')) v.innerHTML = viewBoat(r.slice(5));
  else if (r === 'regatas' || r === 'provas') v.innerHTML = viewRegatas();
  else if (r === 'frota') v.innerHTML = viewFleet();
  else v.innerHTML = viewStandings();
  v.querySelectorAll('.tabs').forEach((t, i) => {
    if (keep[i] != null) t.scrollLeft = keep[i];
    const on = t.querySelector('.on'); if (!on) return;
    const tr = t.getBoundingClientRect(), r2 = on.getBoundingClientRect();
    if (r2.left < tr.left || r2.right > tr.right) t.scrollLeft += r2.left < tr.left ? r2.left - tr.left - 8 : r2.right - tr.right + 8;
  });
  if (same) window.scrollTo(0, y);
}

/* ---------- classificações ---------- */
function viewStandings() {
  if (!S.ctx) return `<div class="empty">Ainda não há campeonatos.${S.canEdit ? '<br><br><button class="btn pri" data-a="newChamp">Criar campeonato</button>' : ''}</div>`;
  const cid = ctxId(), c = S.champs[cid], races = champRaces(cid);
  const tabs = groupsOf(c).concat(champEvents(cid).length > 1 ? [{ k: 'PROVAS', t: 'Por prova' }] : []);
  if (!tabs.find(t => t.k === S.group)) S.group = 'GERAL';
  let body;
  if (S.group === 'PROVAS') body = champEvents(cid).map(([eid, e]) => {
    const rs = eventRaces(eid);
    const rsS = rs.filter(E.isScored), st = E.seriesStandings(rsS, dbState(), { discards: 0, boats: e.entries || [] });
    return `<div class="card"><div class="row spread"><h2><a href="#prova-${esc(eid)}" style="color:inherit">${esc(e.name)}</a></h2><span class="row small muted">${evDates(e)}<button class="btn sm" data-a="export" data-k="event" data-id="${esc(eid)}">Exportar</button></span></div><div class="small muted">${rs.length} regata(s) · ${(e.entries || []).length} inscritos · soma sem descartes</div>${standingsTable(st, rsS, c)}</div>`;
  }).join('') || '<div class="empty">Sem provas.</div>';
  else {
    const racesS = races.filter(E.isScored), st = E.seriesStandings(racesS, dbState(), { champ: c, filter: groupFilter(S.group, c), boats: champEntries(cid) });
    body = standingsTable(st, racesS, c) + `<p class="small muted">DNC = ${st.dnc} pontos (inscritos do grupo no campeonato + 1) · ${st.nDiscards} descarte(s) com ${racesS.length} regatas${racesS.length < races.length ? ` (${races.length - racesS.length} ainda sem resultados)` : ''} · desempates RRS A8. Pontos riscados = descartes.${updatedNote()}</p>`;
  }
  const fin = races.filter(r => r.status === 'final').length;
  return `<section class="row spread"><div><h1>${esc(c.name)}</h1><div class="small muted">${c.dateFrom ? evDates(c) + ' · ' : ''}${champEvents(cid).length} provas · ${races.length} regatas · ${fin} finais${c.season ? ' · ' + esc(c.season) : ''}</div></div>
    <div class="row">${S.canEdit ? `<button class="btn sm" data-a="editChamp" data-id="${esc(cid)}">Definições</button>` : ''}<button class="btn sm" data-a="export">Exportar</button>${STATIC ? '' : `<button class="btn sm" data-a="siteLink" data-id="${esc(cid)}">🌐 Site público</button>`}</div></section>
    <div class="tabs">${tabs.map(t => `<button data-a="grp" data-k="${esc(t.k)}" class="${S.group === t.k ? 'on' : ''}">${esc(t.t)}</button>`).join('')}</div>${closedNote(c)}
    ${body}`;
}
function eventStandings(eid, groupKey) {
  const e = S.events[eid], rules = rulesOfEvent(e), rs = eventRaces(eid).filter(E.isScored);
  // prova única no campeonato: aplica as regras (descartes) do campeonato; várias provas: soma sem descartes
  const single = champEvents(e.champ).length <= 1;
  const opts = single ? { champ: rules } : { discards: 0 };
  return { rs, rules, st: E.seriesStandings(rs, dbState(), Object.assign(opts, { filter: groupFilter(groupKey, rules), boats: e.entries || [] })) };
}
/* tabela de resultados de uma regata (ecrã e exportação) */
function raceTable(race, rules, rows, pending, opts) {
  opts = opts || {};
  const pendingWhat = pending === 'distância' ? 'distância' : 'largada';
  const isToD = race.system.startsWith('ToD');
  const sk = b => opts.skipper && skipperName(skipperIn(b._id, race.event)) ? ' · ' + skipperName(skipperIn(b._id, race.event)) : '';
  const tr = rows.map(x => {
    const b = Object.assign({ _id: x.boatId }, S.boats[x.boatId] || {});
    const boatSub = bb => [bb.sail, modelCase(bb.type), clubShort(bb.clubId)].filter(Boolean).join(' · ') + sk(bb);
    if (x.pending) return `<tr><td class="pos">·</td><td class="boat">${clubIcon(b.clubId)}${boatNameHTML(b, x.name)} ${divChip(b, rules)}<span class="sub">${esc(boatSub(b))}</span></td><td class="n">${esc(x.code || x.finish || '')}</td><td class="n muted" colspan="5">por calcular (falta a ${pendingWhat})</td></tr>`;
    if (x.code) return `<tr><td class="pos">—</td><td class="boat">${clubIcon(b.clubId)}${boatNameHTML(b, x.name)} ${divChip(b, rules)}<span class="sub">${esc(x.note || boatSub(b))}</span></td><td class="code" colspan="5">${esc(x.code)}${x.finish ? ' · ' + esc(x.finish) : ''}</td><td class="n">${ptsF(x.pts)}</td></tr>`;
    return `<tr class="podium-${x.pos}"><td class="pos">${x.pos}</td><td class="boat">${clubIcon(b.clubId)}${boatNameHTML(b, x.name)} ${divChip(b, rules)}<span class="sub">${esc(boatSub(b))}</span></td>
      <td class="n">${esc(x.finish)}</td><td class="n">${E.hms2(x.elapsed)}</td><td class="n" title="${esc(x.certSrc)}">${isToD ? fmt1(x.rating) : fmt4(x.rating)}</td><td class="n">${E.hms2(x.corrected)}</td><td class="n">${x.delta ? '+' + E.hms(x.delta) : '—'}</td><td class="n">${ptsF(x.pts)}</td></tr>`;
  }).join('');
  return `<table><thead><tr><th>#</th><th>Barco</th><th class="n">Chegada</th><th class="n">Decorrido</th><th class="n">${isToD ? 'ToD' : 'ToT'}</th><th class="n">Corrigido</th><th class="n">Delta</th><th class="n">Pts</th></tr></thead><tbody>${tr || '<tr><td colspan="8" class="empty">Sem chegadas.</td></tr>'}</tbody></table>`;
}
function standingsTable(st, races, rules, opts) {
  opts = opts || {};
  if (!st.table.length || !races.length) return '<div class="empty">Sem resultados ainda.</div>';
  const head = races.map((r, i) => `<th class="n" title="${esc(raceTitle(r))}"><a href="#race-${esc(r.id)}">R${i + 1}</a></th>`).join('');
  const rows = st.table.map(r => {
    const b = S.boats[r.boatId] || {};
    const cells = r.cells.map(c => `<td class="n ${c.disc ? 'disc' : ''} ${c.code && !c.disc ? 'code' : ''}"><span>${c.code ? esc(c.code) + ' ' : ''}${ptsF(c.pts)}</span></td>`).join('');
    return `<tr class="podium-${r.rank}"><td class="pos sticky">${r.rank}</td><td class="boat">${clubIcon(b.clubId)}<a href="#boat-${esc(r.boatId)}" style="color:inherit;text-decoration:none">${boatNameHTML(b, r.name)}</a> ${divChip(b, rules)}<span class="sub">${esc(boatSub(b))}</span>${opts.skipper !== false && skipperForRaces(r.boatId, races) ? `<span class="sub">Skipper: ${esc(skipperName(skipperForRaces(r.boatId, races)))}</span>` : ''}</td><td class="n net">${ptsF(r.net)}</td><td class="n muted">${ptsF(r.total)}</td>${cells}</tr>`;
  }).join('');
  return `<div class="scroll"><table><thead><tr><th class="sticky">#</th><th>Barco</th><th class="n">Líq.</th><th class="n">Total</th>${head}</tr></thead><tbody>${rows}</tbody></table></div>`;
}

/* ---------- provas ---------- */
// Regatas: campeonato com uma só prova (ou nenhuma) mostra logo as regatas e os inscritos;
// com várias provas mostra a lista de provas.
function viewRegatas() {
  if (!S.ctx) return `<div class="empty">Escolha ou crie um campeonato no topo.${S.canEdit ? '<br><br><button class="btn pri" data-a="newChamp">Criar campeonato</button>' : ''}</div>`;
  const cid = ctxId(), evs = champEvents(cid);
  if (evs.length === 1) return viewEvent(evs[0][0], true);
  if (evs.length) return viewEvents();
  const c = S.champs[cid];
  return `<section><h1>Regatas</h1><div class="muted">${esc(c.name)}${c.dateFrom ? ' · ' + evDates(c) : ''}</div></section>
    <div class="card"><div class="row spread"><h3>Regatas</h3>${S.canEdit ? `<button class="btn sm pri" data-a="newRace" data-c="${esc(cid)}">+ Nova regata</button>` : ''}</div><div class="small muted">Ainda sem regatas.</div></div>
    <div class="small muted">0 inscritos — <a href="#frota" data-a="fleetGo">${S.canEdit ? 'inscrever barcos na Frota' : 'ver na Frota'}</a></div>`;
}
async function ensureEvent(cid) {
  const evs = champEvents(cid); if (evs.length) return evs[0][0];
  const c = S.champs[cid], eid = uniqueId('events', slug(c.name));
  return await save('events', eid, { name: c.name, champ: cid, clubId: c.clubId || '', dateFrom: c.dateFrom || today(), dateTo: c.dateTo || c.dateFrom || today(), venue: '', entries: [] }) ? eid : null;
}
function viewEvents() {
  const evs = ctxEvents();
  const items = evs.map(([eid, e]) => {
    const rs = eventRaces(eid);
    return `<a class="item" href="#prova-${esc(eid)}"><div class="grow"><div class="title">${esc(e.name)}</div>
      <div class="meta">${evDates(e)}${e.venue ? ' · ' + esc(e.venue) : ''} · ${rs.length} regata(s) · ${(e.entries || []).length} inscritos</div></div>
      <span class="chip st-${rs.length && rs.every(r => r.status === 'final') ? 'final' : 'provisoria'}">${rs.length && rs.every(r => r.status === 'final') ? 'Final' : rs.length ? 'Provisória' : 'Por correr'}</span></a>`;
  }).join('');
  return `<section class="row spread"><div><h1>Regatas</h1><div class="small muted">${esc(S.champs[ctxId()].name)} · ${evs.length} provas</div></div>${S.canEdit ? `<button class="btn pri" data-a="newEvent" data-c="${esc(ctxId())}">+ Nova prova</button>` : ''}</section>
    <div class="list">${items || '<div class="empty">Ainda sem provas neste campeonato.</div>'}</div>`;
}
function viewEvent(eid, single) {
  const e = S.events[eid];
  if (!e) return '<div class="empty">Prova não encontrada.</div>';
  const rules = rulesOfEvent(e), rs = eventRaces(eid);
  const raceItems = rs.map((r, i) => {
    const n = (r.finishes || []).length, nf = (r.finishes || []).filter(f => !f.code || f.code === 'FIN').length;
    return `<a class="item" href="#race-${esc(r.id)}"><div class="idx">R${i + 1}</div><div class="grow"><div class="title">${esc(raceTitle(r))}</div>
      <div class="meta">${dPT(r.date)} · ${r.start ? 'largada ' + esc(r.start.slice(0, 5)) : 'largada por ler'} · ${esc(E.SYSTEMS[r.system] || r.system)}${r.distance ? ' · ' + esc(r.distance) + ' NM' : ''}</div>
      <div class="meta">${nf} chegados de ${n}</div></div><span class="chip st-${r.status === 'final' ? 'final' : 'provisoria'}">${r.status === 'final' ? 'Final' : 'Provisória'}</span>${canEditEv(r.event) ? `<button class="btn sm" data-a="editRace" data-id="${esc(r.id)}">Editar</button>` : ''}</a>`;
  }).join('');
  const entries = (e.entries || []).filter(id => S.boats[id]).map(id => [id, S.boats[id]]).sort(byName);
  const tabs = groupsOf(rules);
  if (!tabs.find(t => t.k === S.evGroup)) S.evGroup = 'GERAL';
  const { st } = eventStandings(eid, S.evGroup);
  const champ = e.champ && S.champs[e.champ];
  const head = single
    ? `<section class="row spread"><div><h1>Regatas</h1><div class="muted">${esc(champ ? champ.name : e.name)} · ${evDates(champ && champ.dateFrom ? champ : e)}${e.venue ? ' · ' + esc(e.venue) : ''}</div></div>${S.canEdit && champ ? `<button class="btn pri" data-a="newEvent" data-c="${esc(e.champ)}" title="Cada prova tem as suas inscrições e as suas regatas">+ Nova prova</button>` : ''}</section>`
    : `<section><div class="small muted"><a href="#regatas">Regatas</a>${champ ? ' · ' + esc(champ.name) : ''}</div>
      <div class="row spread"><h1>${esc(e.name)}</h1>${canEditEv(eid) ? `<button class="btn sm" data-a="editEvent" data-id="${esc(eid)}">Editar prova</button>` : ''}</div>
      <div class="muted">${evDates(e)}${e.venue ? ' · ' + esc(e.venue) : ''}${S.clubs[e.clubId] ? ' · ' + esc(S.clubs[e.clubId].name) : ''}</div></section>`;
  const lockBar = e.locked
    ? `<div class="info row spread" style="align-items:center"><span>🔒 <b>Prova fechada</b> a ${dPT(String(e.locked.at || '').slice(0, 10))} — resultados publicados e certificados congelados.</span>${S.canEdit ? `<button class="btn sm" data-a="evUnlock" data-id="${esc(eid)}">Reabrir prova</button>` : ''}</div>`
    : (S.canEdit && rs.length ? `<div class="row" style="justify-content:flex-end"><button class="btn sm" data-a="evLock" data-id="${esc(eid)}" title="Congela certificados e bloqueia alterações">🔒 Fechar prova (resultados publicados)</button></div>` : '');
  return `${head}${lockBar}
    <div class="card"><div class="row spread"><h3>Regatas</h3>${canEditEv(eid) ? `<button class="btn sm pri" data-a="newRace" data-e="${esc(eid)}">+ Nova regata</button>` : ''}</div>
      <div class="list">${raceItems || '<div class="small muted">Ainda sem regatas.</div>'}</div></div>
    ${single ? '' : `<div class="card"><div class="row spread"><h3>Classificação da prova</h3><span class="row small muted">${champEvents(e.champ).length > 1 ? 'soma sem descartes' : st.nDiscards + ' descarte(s)'}<button class="btn sm" data-a="export" data-k="event" data-id="${esc(eid)}">Exportar</button></span></div>
      <div class="tabs">${tabs.map(t => `<button data-a="egrp" data-k="${esc(t.k)}" class="${S.evGroup === t.k ? 'on' : ''}">${esc(t.t)}</button>`).join('')}</div>${closedNote(rules)}
      ${standingsTable(st, rs, rules)}</div>`}
    <div class="small muted">${entries.length} inscritos${entries.length ? '' : ' — '}${entries.length ? ' · ' : ''}<a href="#frota" data-a="fleetGo">${S.canEdit ? 'gerir inscrições na Frota' : 'ver na Frota'}</a></div>
    ${(() => { const nc = entries.filter(([, b]) => !b.classRef && !E.certAt(b, e.dateFrom || today(), dbState())).length; return nc ? `<div class="warn">⚠ ${nc} inscrito${nc > 1 ? 's' : ''} sem certificado — <a href="#frota" data-a="fleetGo">resolver na Frota</a></div>` : ''; })()}`;
}

/* ---------- regata ---------- */
function viewRace(id) {
  const r0 = S.races[id];
  if (!r0) return '<div class="empty">Regata não encontrada.</div>';
  const race = withEnt(id, r0), ev = S.events[race.event] || {}, rules = rulesOfRace(race);
  const idx = eventRaces(race.event).findIndex(x => x.id === id) + 1;
  const { problems } = E.scoreRace(race, dbState());
  const notEntered = (race.finishes || []).filter(f => S.boats[f.boatId] && !(ev.entries || []).includes(f.boatId)).map(f => S.boats[f.boatId].name);
  if (notEntered.length) problems.push('Não inscritos nesta prova: ' + notEntered.join(', '));
  const tabs = groupsOf(rules);
  if (!tabs.find(t => t.k === S.raceGroup)) S.raceGroup = 'GERAL';
  const { rows, pending } = E.raceResults(race, dbState(), groupFilter(S.raceGroup, rules));
  const pendingWhat = pending === 'distância' ? 'distância' : 'largada';
  const isToD = race.system.startsWith('ToD');
  const photos = STATIC ? '' : (race.photos || []).map(p => `<a href="/_blob/${esc(p)}" target="_blank" rel="noopener"><img src="/_blob/${esc(p)}" alt="Folha de chegadas"></a>`).join('');
  // separadores da regata: Classificação | Chegadas (registo por ordem de chegada + folha/fotos)
  const finTab = canEditEv(race.event) || !!photos || (race.finishes || []).length > 0;
  const st0 = E.secs(race.start);
  const finList = (race.finishes || []).map(f => ({ f, s: E.secs(f.finish) })).sort((x, y) => (x.s == null) - (y.s == null) || (x.s - y.s)).map((x, i) => { const b = S.boats[x.f.boatId] || { name: x.f.boatId }; const el = x.s != null && st0 != null ? x.s + 86400 * (x.f.dayOffset || 0) - st0 : null; return `<tr><td class="pos">${x.s != null ? i + 1 : '—'}</td><td class="boat">${clubIcon(b.clubId)}${esc(b.name)}</td><td class="n">${esc(x.f.finish || '')}${x.f.code && x.f.code !== 'FIN' ? ' <span class="code">' + esc(x.f.code) + '</span>' : ''}</td><td class="n">${el != null ? E.hms2(el) : ''}</td></tr>`; }).join('');
  return `<section class="row spread"><div><div class="small muted"><a href="#${champEvents(ev.champ).length > 1 ? 'prova-' + esc(race.event) : 'regatas'}">${champEvents(ev.champ).length > 1 ? esc(ev.name || 'Prova') : 'Regatas'}</a> · R${idx}</div><h1>${esc(raceTitle(race))}</h1></div>
      <div class="row"><span class="chip st-${race.status === 'final' ? 'final' : 'provisoria'}">${race.status === 'final' ? 'Final' : 'Provisória'}</span>${canEditEv(race.event) ? `<button class="btn sm" data-a="editRace" data-id="${esc(id)}">Editar regata</button>` : isLocked(race.event) ? '<span class="chip">🔒 fechada</span>' : ''}</div></section>
    <div class="kpis"><div class="kpi"><b>${dPT(race.date).slice(0, 5)}</b><span>${esc(race.date.slice(0, 4))}</span></div><div class="kpi"><b>${race.start ? esc(race.start.slice(0, 5)) : '—'}</b><span>${race.start ? 'largada' : 'largada por ler'}</span></div>
      <div class="kpi"><b>${esc(race.system.replace('_', ' '))}</b><span>${race.system.endsWith('WL') ? 'barl./sotav.' : race.system.endsWith('GPH') ? 'GPH' : 'costeiro'}</span></div>${race.distance ? `<div class="kpi"><b>${esc(race.distance)} NM</b><span>distância</span></div>` : ''}${race.timeLimitDur ? `<div class="kpi"><b>${esc(race.timeLimitDur.slice(0, 5))}</b><span>tempo limite</span></div>` : race.timeLimit ? `<div class="kpi"><b>${esc(race.timeLimit.slice(0, 5))}</b><span>hora limite</span></div>` : ''}</div>
    ${problems.map(p => `<div class="warn">${esc(p)}</div>`).join('')}
    ${finTab ? `<div class="tabs rtabs"><button data-a="rtab" data-k="class" class="${S.raceTab !== 'fin' ? 'on' : ''}">Classificação</button><button data-a="rtab" data-k="fin" class="${S.raceTab === 'fin' ? 'on' : ''}">Chegadas${photos ? ' e folha' : ''}</button></div>` : ''}
    ${S.raceTab === 'fin' && finTab ? `
    <div class="card"><div class="row spread"><h3>Chegadas registadas</h3>${canEditEv(race.event) ? `<button class="btn sm pri" data-a="editFin" data-id="${esc(id)}">Editar chegadas</button>` : ''}</div>
      <div class="scroll"><table><thead><tr><th>#</th><th>Barco</th><th class="n">Chegada</th><th class="n">Decorrido</th></tr></thead><tbody>${finList || '<tr><td colspan="4" class="empty">Ainda sem chegadas.</td></tr>'}</tbody></table></div></div>
    ${canEditEv(race.event) || photos ? `<div class="card photo"><div class="row spread"><h3>Folha de chegadas</h3>${canEditEv(race.event) ? `<label class="btn sm" for="photoIn">Adicionar foto</label><input id="photoIn" type="file" accept="image/*" data-id="${esc(id)}" hidden>` : ''}</div>${photos || '<div class="small muted">Sem fotografia. Adicione a foto da folha para a ler com o Claude e para ficar como registo.</div>'}
      ${canEditEv(race.event) && (race.photos || []).length ? `<button class="btn" data-a="readSheet" data-id="${esc(id)}">Ler folha com o Claude</button>` : ''}</div>` : ''}` : `
    <div class="tabs">${tabs.map(t => `<button data-a="rgrp" data-k="${esc(t.k)}" class="${S.raceGroup === t.k ? 'on' : ''}">${esc(t.t)}</button>`).join('')}</div>
    <div class="scroll">${raceTable(race, rules, rows, pending)}</div>
    <p class="small muted">Siglas (DNF, DNS, RET…) = inscritos na prova + 1 (RRS A5.2). Inscritos sem resultado ficam DNC nas classificações. Rating = certificado em vigor a ${dPT(race.ratingDate || race.date)}${race.ratingDate && race.ratingDate !== race.date ? ' (1.º dia da prova)' : ''}; toque no valor para ver a origem.</p>
    <div class="row"><button class="btn" data-a="export" data-k="race" data-id="${esc(id)}">Exportar</button></div>`}`;
}

/* ---------- editor de chegadas ---------- */
function openFinishEditor(id, proposal) {
  const race = S.races[id];
  S.edit = { id, start: race.start || '', dist: race.distance ? String(race.distance).replace('.', ',') : '', rows: (proposal || race.finishes || []).map(f => Object.assign({}, f)) };
  drawFinishEditor();
}
function drawFinishEditor() {
  const ed = S.edit, race = S.races[ed.id], ev = S.events[race.event] || {};
  const entered = new Set(ev.entries || []);
  const boatsSorted = Object.entries(S.boats).filter(([bid]) => entered.has(bid) || ed.rows.some(r => r.boatId === bid)).sort(byName);
  const opts = sel => '<option value="">— barco —</option>' + boatsSorted.map(([bid, b]) => `<option value="${esc(bid)}" ${bid === sel ? 'selected' : ''}>${esc(b.name)}${b.sail ? ' (' + esc(b.sail) + ')' : ''}${entered.has(bid) ? '' : ' · não inscrito'}</option>`).join('');
  const rows = ed.rows.map((f, i) => `<div class="fin-row"><select data-fi="${i}" data-k="boatId" aria-label="Barco ${i + 1}">${opts(f.boatId)}</select>
     <input data-fi="${i}" data-k="finish" value="${esc(f.finish || '')}" placeholder="hh:mm:ss" inputmode="numeric" aria-label="Hora de chegada ${i + 1}">
     <select data-fi="${i}" data-k="code" aria-label="Sigla ${i + 1}">${CODES.map(c => `<option ${(f.code || 'FIN') === c ? 'selected' : ''}>${c}</option>`).join('')}</select>
     <button class="x" data-a="finDel" data-i="${i}" aria-label="Remover linha">×</button>${f.read ? `<div class="small muted" style="grid-column:1/-1">lido: “${esc(f.read)}”${f.boatId ? '' : ' · escolha o barco'}</div>` : ''}</div>`).join('');
  const inRace = new Set(ed.rows.map(r => r.boatId));
  const quick = boatsSorted.filter(([bid]) => !inRace.has(bid) && entered.has(bid)).map(([bid, b]) => `<button class="btn sm" data-a="finAdd" data-b="${esc(bid)}">${esc(b.name)}</button>`).join('');
  const isToD = String(race.system || '').startsWith('ToD');
  dialog(`Chegadas · ${raceTitle(race)}`, `<div class="grid-f">${field('finStart', 'Hora de largada', ed.start, 'placeholder="hh:mm:ss" inputmode="numeric"')}${isToD ? field('finDist', 'Distância do percurso (NM)', ed.dist, 'placeholder="ex.: 12,4" inputmode="decimal"') : ''}</div>${ed.startNote ? `<div class="small muted">${esc(ed.startNote)}</div>` : ''}
    <div class="small muted">Ordem de chegada. FIN = chegou (precisa de hora). Siglas DNF/DNS/RET… para barcos que estiveram na regata. Inscritos que não estão aqui ficam DNC.</div>
    <div class="list">${rows || '<div class="muted small">Sem linhas.</div>'}</div>
    <div class="row"><button class="btn sm" data-a="finAdd">+ Linha</button></div>
    <details><summary class="small">Adicionar inscrito (${quick ? 'faltam ' + (boatsSorted.filter(([bid]) => !inRace.has(bid) && entered.has(bid)).length) : 'todos na lista'})</summary><div class="row" style="margin-top:8px">${quick || '<span class="small muted">Para adicionar outro barco, inscreva-o primeiro na prova.</span>'}</div></details>
    <div class="row spread"><button class="btn" data-a="finCancel">Cancelar</button><button class="btn pri" data-a="finSave">Gravar chegadas</button></div>`);
  $('#dlgB').oninput = $('#dlgB').onchange = e => {
    const el = e.target; if (el.id === 'finStart') { S.edit.start = el.value.trim(); if (e.type === 'change' && E.secs(S.edit.start) != null) el.value = S.edit.start = cleanTime(S.edit.start); return; } if (el.id === 'finDist') { S.edit.dist = el.value; return; } if (el.dataset.fi == null) return;
    const f = S.edit.rows[+el.dataset.fi]; f[el.dataset.k] = el.value;
    if (el.dataset.k === 'finish') { f.finish = el.value.trim(); if (e.type === 'change' && E.secs(f.finish) != null) el.value = f.finish = cleanTime(f.finish); }
  };
}

/* ---------- frota: barcos, skippers, clubes ---------- */
function viewFleet() {
  // site público: só a lista de inscritos do campeonato escolhido (geral e por prova)
  if (STATIC) { S.fleetTab = 'champ'; return viewFleetEntries(''); }
  const cid = S.ctx ? ctxId() : null, entered = cid ? champEntries(cid).filter(id => S.boats[id]) : [];
  const tabs = [['champ', 'Inscritos', entered.length], ['boats', 'Base de dados', Object.keys(S.boats).length], ['skippers', 'Skippers', Object.keys(S.skippers).length], ['clubs', 'Clubes', Object.keys(S.clubs).length]];
  const t = S.fleetTab;
  const head = `<div class="tabs">${tabs.map(([k, n, c]) => `<button data-a="fleetTab" data-k="${k}" class="${t === k ? 'on' : ''}">${n} (${c})</button>`).join('')}</div>`;
  if (t === 'skippers') {
    const list = Object.entries(S.skippers).sort(byName).map(([id, s]) => {
      const boats = Object.values(S.boats).filter(b => b.skipperId === id).map(b => b.name).join(', ');
      return `<div class="item"><div class="grow"><div class="title">${esc(s.name)}</div><div class="meta">${esc(clubShort(s.clubId) || 'sem clube')}${s.license ? ' · licença ' + esc(s.license) : ''}${boats ? ' · ' + esc(boats) : ''}</div></div>${S.canEdit ? `<button class="btn sm" data-a="editSkipper" data-id="${esc(id)}">Editar</button>` : ''}</div>`;
    }).join('');
    return `<section class="row spread"><h1>Skippers</h1>${S.canEdit ? '<button class="btn pri" data-a="newSkipper">+ Novo skipper</button>' : ''}</section>${head}<div class="list">${list || '<div class="empty">Sem skippers.</div>'}</div>`;
  }
  if (t === 'clubs') {
    const list = Object.entries(S.clubs).sort(byName).map(([id, c]) => {
      const nb = Object.values(S.boats).filter(b => b.clubId === id).length;
      return `<div class="item">${clubIcon(id, true)}<div class="grow"><div class="title">${esc(c.name)}</div><div class="meta">${esc(c.short || '')} · ${nb} barco(s)</div></div>${S.canEdit ? `<button class="btn sm" data-a="editClub" data-id="${esc(id)}">Editar</button>` : ''}</div>`;
    }).join('');
    return `<section class="row spread"><h1>Clubes</h1>${S.canEdit ? '<button class="btn pri" data-a="newClub">+ Novo clube</button>' : ''}</section>${head}<div class="list">${list || '<div class="empty">Sem clubes.</div>'}</div>`;
  }
  if (t === 'champ') return viewFleetEntries(head);
  const q = S.fleetQ || '';
  const champMode = false;
  const pool = champMode ? entered.map(id => [id, S.boats[id]]) : Object.entries(S.boats);
  const list = pool.filter(([, b]) => !q || norm(b.name + b.sail + b.type + skipperName(b.skipperId) + clubShort(b.clubId) + (b.aka || []).join('')).includes(norm(q))).sort(byName);
  const d = today();
  const evCount = id => champEvents(cid).filter(([, e]) => (e.entries || []).includes(id)).length;
  const items = list.map(([id, b]) => {
    const cl = E.ratingAt(b, d, 'ToT_CL', dbState()), wl = E.ratingAt(b, d, 'ToT_WL', dbState());
    const k = cl ? cl.cert.kind || 'orc' : null;
    return `<a class="item" href="#boat-${esc(id)}"><div class="grow"><div class="title">${boatNameHTML(b)}</div><div class="meta">${esc(boatSub(b))}${b.skipperId ? ' · ' + esc(skipperName(b.skipperId)) : ''}${champMode ? ' · ' + evCount(id) + ' prova(s)' : ''}</div>
      <div class="meta num">ToT costeiro ${fmt4(cl && cl.value)} · barl./sotav. ${fmt4(wl && wl.value)}</div></div>${k ? `<span class="chip k-${esc(k)}">${esc(k)}</span>` : '<span class="chip">sem rating</span>'}${S.canEdit && cid ? (champMode ? `<button class="btn sm dang" data-a="unenroll" data-id="${esc(id)}">Retirar</button>` : enrollBtn(id, evCount(id))) : ''}</a>`;
  }).join('');
  const intro = champMode
    ? `<div class="small muted">${cid ? `Barcos inscritos em pelo menos uma prova de ${esc(S.champs[cid].name)}. Inscreva barcos em Regatas → Gerir inscrições, ou na Base de dados com o botão Inscrever.` : 'Escolha um campeonato no topo.'}</div>`
    : '<div class="small muted">Todos os barcos guardados. Estar na base de dados não inscreve o barco em nenhuma prova.</div>';
  return `<section class="row spread"><h1>${champMode ? 'Frota' : 'Base de dados'}</h1>${S.canEdit && !champMode ? '<button class="btn pri" data-a="newBoat">+ Novo barco</button>' : ''}</section>${head}${intro}
    <input id="fleetQ" value="${esc(q)}" placeholder="Procurar barco, vela, tipo, skipper ou clube" style="padding:9px 11px;border:1px solid var(--line);border-radius:10px;background:var(--surface)">
    <div class="small muted">${list.length} barcos · ratings em vigor hoje (${dPT(d)})</div>
    <div class="list">${items || `<div class="empty">${champMode ? 'Ainda sem barcos inscritos neste campeonato.' : 'Sem barcos.'}</div>`}</div>`;
}
/* Frota → Inscritos: gestão das inscrições do campeonato (por prova quando há várias). */
function entryRow(id, eid, rules, racedIds, day) {
  const b = S.boats[id];
  const del = !(eid ? canEditEv(eid) : S.canEdit) ? (S.canEdit ? '<td></td>' : '') : `<td>${eid ? (racedIds.has(id) ? '<span class="small muted" title="Tem resultados nesta prova">—</span>' : `<button class="x btn sm dang" data-a="entryDel" data-e="${esc(eid)}" data-id="${esc(id)}" aria-label="Retirar ${esc(b.name)}" title="Retirar da prova">×</button>`) : `<button class="btn sm dang" data-a="unenroll" data-id="${esc(id)}">Retirar</button>`}</td>`;
  return `<tr><td class="boat">${clubIcon(b.clubId)}<a href="#boat-${esc(id)}" style="color:inherit;text-decoration:none">${boatNameHTML(b)}</a> ${divChip(b, rules)}<span class="sub">${esc([b.sail, modelCase(b.type)].filter(Boolean).join(' · '))}</span><span class="sub">${(() => { const sk = skipperIn(id, eid), own = eid && sk !== b.skipperId; return `${esc(skipperName(sk) || 'sem skipper')}${own ? ' <span class="chip" title="Skipper só nesta prova">nesta prova</span>' : ''}${clubShort(b.clubId) ? ' · ' + esc(clubShort(b.clubId)) : ''}${canEditEv(eid) ? ` <button class="btn sm" data-a="entSkip" data-e="${esc(eid)}" data-id="${esc(id)}" title="Mudar o skipper nesta prova" style="padding:0 6px">✎</button>` : ''}`; })()}</span></td><td>${E.certAt(b, day, dbState()) ? '<span class="chip k-orc">ok</span>' : S.canEdit ? `<button class="btn sm dang" data-a="addCert" data-id="${esc(id)}">sem certificado</button>` : '<span class="chip">sem certificado</span>'}</td>${del}</tr>`;
}
/* ---------- verificação automática dos certificados dos inscritos (base ORC da app) ----------
   Para cada barco inscrito numa prova compara o certificado em uso com a base ORC:
   certificado próprio mais recente, certificado (ou origem da cópia) já não ativo, origem com certificado
   mais recente, valores diferentes da ORC e certificados de anos anteriores. "Marcar como verificado" cala os
   avisos desse certificado até aparecer na ORC um certificado emitido depois dessa data. */
function certIssues(id, day) {
  const b = S.boats[id], rows = (S.catalog && S.catalog.rows) || [];
  if (!b || !rows.length) return [];
  const year = day.slice(0, 4), out = [], byRef = ref => ref && rows.find(r => r[10] === ref);
  const m = certMatches(b.name, b.sail, b.type);
  if (b.classRef) { // monotipia: rating da classe; só interessa saber se tem certificado ORC próprio registado (Entry List)
    const has = (b.certs || []).some(x => (x.kind || 'orc') === 'orc' && (x.from || '') <= day);
    const own = m.own.filter(r => String(r[5]).slice(0, 4) === year && String(r[5]) <= day);
    if (!has && own.length) out.push({ lvl: 'info', msg: `tem certificado ORC ${year} próprio (${own[0][10]}, ${dPT(own[0][5])}) não registado: na Entry List aparece como Atribuído`, ref: own[0][10], k: 'orc', issued: own[0][5] });
    return out;
  }
  const c = E.certAt(b, day, dbState());
  if (!c) return [{ lvl: 'warn', msg: 'sem certificado em vigor nesta data' }];
  const kind = c.kind || 'orc', src = byRef(c.ref);
  const srcYear = (String(c.src || '').match(/\b(?:19|20)\d{2}\b/g) || []).pop();
  const cDate = String((src && src[5]) || (c.year ? c.year + '-01-01' : srcYear ? srcYear + '-01-01' : c.from) || '');
  const ownNew = m.own.filter(r => r[10] !== c.ref && String(r[5]) > (kind === 'orc' ? cDate : '0000'));
  if (ownNew.length) { const r = ownNew[0]; out.push({ lvl: 'warn', msg: `${kind === 'orc' ? 'há certificado ORC próprio mais recente' : 'tem certificado ORC próprio'}: ${r[0]} ${r[1]} ${r[3]} de ${dPT(r[5])} (ToT ${fmt4(r[7])} / ${fmt4(r[8])})`, ref: r[10], k: 'orc', issued: r[5] }); }
  if (c.ref && !src) out.push({ lvl: 'warn', msg: kind === 'orc' ? `o certificado em uso (${c.ref}) já não está ativo na ORC: expirou ou foi substituído` : `o certificado de origem da cópia (${c.ref}) já não está ativo na ORC` });
  if (src) {
    const newer = rows.filter(r => r[10] !== src[10] && norm(r[0]) === norm(src[0]) && norm(r[1]) === norm(src[1]) && String(r[5]) > String(src[5])).sort((x, y) => String(y[5]).localeCompare(String(x[5])));
    if (newer.length) { const r = newer[0]; out.push({ lvl: 'warn', msg: `${kind === 'orc' ? 'há certificado mais recente' : 'a origem (' + src[0] + ') tem certificado mais recente'}: ${dPT(r[5])} (ToT ${fmt4(r[7])} / ${fmt4(r[8])})`, ref: r[10], k: kind === 'orc' ? 'orc' : 'copiado', issued: r[5] }); }
    if (Math.abs((c.ToT_CL || 0) - src[7]) > 0.00015 || Math.abs((c.ToT_WL || 0) - src[8]) > 0.00015) out.push({ lvl: 'warn', msg: `valores diferentes da ORC: app ${fmt4(c.ToT_CL)} / ${fmt4(c.ToT_WL)} · ORC ${fmt4(src[7])} / ${fmt4(src[8])}`, ref: src[10], k: kind === 'orc' ? 'orc' : 'copiado', issued: src[5] });
  }
  const cYear = cDate.slice(0, 4);
  if (cYear && cYear < year && !ownNew.length) {
    const mod = m.model.filter(r => String(r[5]).slice(0, 4) === year).map(r => r[7]).sort();
    out.push({ lvl: 'info', msg: `certificado de ${cYear}${kind === 'orc' ? '' : ' (atribuído)'}` + (mod.length ? ` · há ${mod.length} certificado(s) ${year} do modelo na ORC (ToT ${fmt4(mod[0])}–${fmt4(mod[mod.length - 1])})` : ' · sem certificados do modelo este ano na base ORC') });
  }
  // verificado à mão: só volta a avisar se aparecer na ORC um certificado emitido depois da verificação
  if (c.verified) return out.filter(x => x.issued && String(x.issued) > c.verified.slice(0, 10));
  return out;
}
function certCheckCard(eid) {
  const ev = S.events[eid]; if (!ev || !S.canEdit || ev.locked) return '';
  if (!S.catalog) { loadCatalog().then(() => render()); return '<div class="card small muted">🔎 A verificar os certificados com a base ORC…</div>'; }
  const day = ev.dateFrom || today(), ids = (ev.entries || []).filter(b => S.boats[b]).sort((a, b) => S.boats[a].name.localeCompare(S.boats[b].name));
  const items = ids.map(id => [id, certIssues(id, day)]).filter(([, l]) => l.length);
  const nWarn = items.filter(([, l]) => l.some(x => x.lvl === 'warn')).length;
  const built = S.catalog.built || '', old = built && (Date.now() - new Date(built + 'T12:00:00Z')) / 864e5 > 30;
  const row = ([id, l]) => `<div class="item" style="align-items:flex-start"><div class="grow"><div class="title">${boatNameHTML(S.boats[id])}</div>${l.map(x => `<div class="small" style="margin-top:2px">${x.lvl === 'warn' ? '⚠️' : 'ℹ️'} ${esc(x.msg)}${x.ref && x.k ? ` <button class="btn sm" data-a="catUse" data-b="${esc(id)}" data-ref="${esc(x.ref)}" data-k="${x.k}">Usar este</button>` : ''}</div>`).join('')}</div>
    <div class="row" style="flex-direction:column;gap:4px"><button class="btn sm" data-a="addCert" data-id="${esc(id)}">Certificados</button>${E.certAt(S.boats[id], day, dbState()) && !S.boats[id].classRef ? `<button class="btn sm" data-a="certOk" data-b="${esc(id)}" data-d="${esc(day)}" title="Confirmo que este certificado está correto">Verificado</button>` : ''}</div></div>`;
  return `<div class="card"><div class="row spread"><h3>🔎 Verificação de certificados</h3><span class="small muted">base ORC de ${built ? dPT(built) : '—'}</span></div>
    ${old ? '<div class="warn small">A base ORC da app tem mais de 30 dias: peça para a atualizar antes de confiar nesta verificação.</div>' : ''}
    ${items.length ? `<div class="small muted">${nWarn ? `${nWarn} barco(s) com avisos` : 'Sem avisos'}${items.length > nWarn ? ` · ${items.length - nWarn} com informação` : ''}. "Verificado" cala os avisos desse certificado até haver na ORC um certificado mais recente.</div><div class="list">${items.map(row).join('')}</div>` : `<div class="small">✅ ${ids.length} inscritos: todos os certificados estão de acordo com a base ORC.</div>`}</div>`;
}
function viewFleetEntries(head) {
  if (!S.ctx) return `<section><h1>Frota</h1></section>${head}<div class="empty">Escolha ou crie um campeonato no topo.</div>`;
  const cid = ctxId(), c = S.champs[cid], evs = champEvents(cid), rules = c;
  let eid = null;
  if (evs.length > 1) {
    if (S.fleetEv !== 'all' && !(S.events[S.fleetEv] && S.events[S.fleetEv].champ === cid)) S.fleetEv = evs[0][0];
    eid = S.fleetEv === 'all' ? null : S.fleetEv;
  } else eid = evs.length ? evs[0][0] : null;
  const single = evs.length <= 1, ev = eid ? S.events[eid] : null;
  const ids = (ev ? ev.entries || [] : champEntries(cid)).filter(id => S.boats[id]);
  const q = norm(S.fleetQ || '');
  const day0 = (ev && ev.dateFrom) || c.dateFrom || today();
  const missing = ids.filter(id => !S.boats[id].classRef && !E.certAt(S.boats[id], day0, dbState())).sort((a, b) => S.boats[a].name.localeCompare(S.boats[b].name));
  if (!missing.length) S.fleetNoCert = false;
  const shown = ids.filter(id => { const b = S.boats[id]; if (S.fleetNoCert && !missing.includes(id)) return false; return !q || norm(b.name + b.sail + b.type + skipperName(skipperIn(id, eid)) + clubShort(b.clubId) + (b.aka || []).join('')).includes(q); }).sort((a, b) => S.boats[a].name.localeCompare(S.boats[b].name));
  const racedIds = new Set((eid ? eventRaces(eid) : champRaces(cid)).flatMap(r => (r.finishes || []).map(f => f.boatId)));
  const day = (ev && ev.dateFrom) || c.dateFrom || today();
  const target = eid ? `data-e="${esc(eid)}"` : single ? `data-c="${esc(cid)}"` : '';
  const canAct = S.canEdit && (eid || single) && !(eid && isLocked(eid));
  const actions = !canAct ? '' : `<div class="row">
      <label class="btn sm" for="impFile">Importar lista (Excel, CSV, PDF ou foto)</label><input id="impFile" type="file" accept=".xlsx,.xls,.csv,.ods,.pdf,application/pdf,image/*" ${target} hidden>
      <button class="btn sm" data-a="entries" ${eid ? `data-id="${esc(eid)}"` : `data-c="${esc(cid)}"`}>Escolher da base de dados</button>
      <button class="btn sm pri" data-a="newBoat" ${target}>+ Novo barco</button>
      ${eid && ids.length ? `<button class="btn sm dang" data-a="entryDelAll" data-e="${esc(eid)}">Retirar todos</button>` : ''}</div>
    <div class="small muted">Excel/CSV: títulos Barco, Vela, Modelo, Skipper, Licença, Clube (só "Barco" é obrigatório). PDF ou foto da lista: lido com o Claude — confirme na pré-visualização.</div>`;
  const evTabs = evs.length > 1 ? `<div class="tabs">${evs.map(([k, e]) => `<button data-a="fleetEv" data-k="${esc(k)}" class="${S.fleetEv === k ? 'on' : ''}">${esc(e.name)} (${(e.entries || []).length})</button>`).join('')}<button data-a="fleetEv" data-k="all" class="${S.fleetEv === 'all' ? 'on' : ''}">Todas (${champEntries(cid).length})</button></div>` : '';
  const noCert = STATIC ? 0 : missing.length;
  return `<section><h1>${STATIC ? 'Inscritos' : 'Frota'}</h1><div class="muted">${esc(c.name)}${ev && !single ? ' · ' + esc(ev.name) : ''} · ${ids.length} inscritos${noCert ? ` · <span style="color:var(--flag-r)">${noCert} sem certificado</span>` : ''}</div></section>
    ${head}${evTabs}${ids.length ? `<div class="row"><button class="btn sm" data-a="entryList" ${eid ? `data-e="${esc(eid)}"` : `data-c="${esc(cid)}"`}>📋 Exportar Entry List${ev && !single ? ' · ' + esc(ev.name) : ''}</button></div>` : ''}${noCert ? `<div class="warn row spread" style="align-items:center"><b>⚠ ${noCert} barco${noCert > 1 ? 's' : ''} sem certificado</b><div class="row">${S.fleetNoCert ? '<button class="btn sm" data-a="noCertFilter">Mostrar todos</button>' : '<button class="btn sm" data-a="noCertFilter">Ver só esses</button>'}${S.canEdit ? `<button class="btn sm pri" data-a="certQueue" data-ids="${esc(missing.join(','))}">Resolver um a um</button>` : ''}</div></div>` : ''}${actions}
    ${eid ? certCheckCard(eid) : ''}
    <input id="fleetQ" value="${esc(S.fleetQ || '')}" placeholder="Procurar inscrito" style="padding:9px 11px;border:1px solid var(--line);border-radius:10px;background:var(--surface)">
    ${shown.length ? `<div class="scroll"><table><thead><tr><th>Barco · skipper · clube</th><th>Cert.</th>${S.canEdit ? '<th></th>' : ''}</tr></thead><tbody>${shown.map(id => entryRow(id, eid, rules, racedIds, day)).join('')}</tbody></table></div>`
      : `<div class="empty">${ids.length ? 'Nenhum inscrito corresponde à pesquisa.' : !single && !eid ? 'Ainda sem inscritos.' : 'Ainda sem inscritos. Importe a lista, escolha da base de dados ou crie um barco novo.'}</div>`}`;
}
function viewBoat(id) {
  const b = S.boats[id]; if (!b) return '<div class="empty">Barco não encontrado.</div>';
  const certs = (b.classRef && S.classes[b.classRef] ? S.classes[b.classRef].certs : b.certs || []).map((c, i) => ({ c, i })).sort((x, y) => (y.c.from || '').localeCompare(x.c.from || ''));
  const races = Object.entries(S.races).filter(([, r]) => (r.finishes || []).some(f => f.boatId === id)).sort((x, y) => y[1].date.localeCompare(x[1].date));
  const evs = Object.entries(S.events).filter(([, e]) => (e.entries || []).includes(id)).sort((x, y) => (y[1].dateFrom || '').localeCompare(x[1].dateFrom || ''));
  const sk = S.skippers[b.skipperId];
  const crow = ({ c, i }) => `<tr><td>${dPT(c.from)}</td><td><span class="chip k-${esc(c.kind || 'orc')}">${esc(c.kind || 'orc')}</span></td><td class="n">${fmt4(c.ToT_CL)}</td><td class="n">${fmt4(c.ToT_WL)}</td><td class="n">${fmt1(E.certValue(c, 'ToD_CL'))}</td><td class="n">${c.GPH ? fmt1(c.GPH) : '—'}</td><td class="n">${c.CDL ? Number(c.CDL).toFixed(3) : '—'}</td><td class="small" style="white-space:normal;min-width:160px">${esc(c.src || '')}</td>${S.canEdit && !b.classRef ? `<td><button class="x btn sm dang" data-a="certDel" data-b="${esc(id)}" data-i="${i}" aria-label="Apagar certificado">×</button></td>` : ''}</tr>`;
  return `<section><div class="small muted"><a href="#frota">Frota</a></div><div class="row spread"><h1>${boatNameHTML(b)} ${divChip(b)}</h1>${S.canEdit ? `<button class="btn sm" data-a="editBoat" data-id="${esc(id)}">Editar</button>` : ''}</div>
    <div class="muted">${esc([b.sail, b.type].filter(Boolean).join(' · '))}</div>${(b.aka || []).length ? `<div class="small muted">Também conhecido por: ${esc(b.aka.join(', '))}</div>` : ''}${b.note ? `<div class="info">${esc(b.note)}</div>` : ''}</section>
    <div class="kpis"><div class="kpi"><b>${esc(sk ? sk.name : '—')}</b><span>skipper${sk && sk.license ? ' · lic. ' + esc(sk.license) : ''}</span></div><div class="kpi"><b>${esc(clubShort(b.clubId) || '—')}</b><span>clube do barco</span></div></div>
    <div class="card"><div class="row spread"><h3>Certificados${b.classRef ? ' da classe ' + esc((S.classes[b.classRef] || {}).name) : ''}</h3>${S.canEdit && !b.classRef ? `<button class="btn sm pri" data-a="addCert" data-id="${esc(id)}">+ Certificado</button>` : ''}</div>
      <div class="small muted">Em cada regata usa-se o certificado em vigor nessa data. ToD costeiro = 600 ÷ ToT quando não indicado.</div>
      <div class="scroll"><table><thead><tr><th>Desde</th><th>Tipo</th><th class="n">ToT cost.</th><th class="n">ToT b/s</th><th class="n">ToD cost.</th><th class="n">GPH</th><th class="n">CDL</th><th>Origem</th>${S.canEdit && !b.classRef ? '<th></th>' : ''}</tr></thead><tbody>${certs.map(crow).join('') || '<tr><td colspan="9" class="muted">Sem certificados.</td></tr>'}</tbody></table></div></div>
    <div class="card"><h3>Provas inscritas</h3>${evs.map(([eid, e]) => `<a class="item" href="#prova-${esc(eid)}"><div class="grow"><div class="title">${esc(e.name)}</div><div class="meta">${evDates(e)}${e.champ && S.champs[e.champ] ? ' · ' + esc(S.champs[e.champ].name) : ''}</div></div></a>`).join('') || '<div class="muted small">Sem inscrições.</div>'}</div>
    <div class="card"><h3>Regatas</h3>${races.map(([rid, r]) => { const res = E.raceResults(withEnt(rid, r), dbState()).rows.find(x => x.boatId === id) || {}; return `<a class="item" href="#race-${esc(rid)}"><div class="grow"><div class="title">${esc(raceTitle(r))}</div><div class="meta">${dPT(r.date)} · ${esc((S.events[r.event] || {}).name || '')}</div></div><b class="num">${res.code ? esc(res.code) : res.pos ? res.pos + 'º' : ''}</b></a>`; }).join('') || '<div class="muted small">Ainda sem regatas.</div>'}</div>`;
}

/* ---------- formulários ---------- */
function dialog(title, html) { $('#dlgT').textContent = title; $('#dlgB').innerHTML = html; $('#dlgB').oninput = $('#dlgB').onchange = null; if (!$('#dlg').open) $('#dlg').showModal(); }
function closeDlg() { $('#dlg').close(); S.edit = null; render(); }
function field(id, label, val, attrs) { return `<label class="f" for="${id}">${label}<input id="${id}" value="${esc(val == null ? '' : val)}" ${attrs || ''}></label>`; }
function sel(id, label, val, opts) { return `<label class="f" for="${id}">${label}<select id="${id}">${opts.map(o => { const [v, t] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(v)}" ${String(v) === String(val ?? '') ? 'selected' : ''}>${esc(t)}</option>`; }).join('')}</select></label>`; }
const v = id => { const el = document.getElementById(id); return el ? el.value.trim() : ''; };
const clubOpts = () => [['', '— sem clube —']].concat(Object.entries(S.clubs).sort(byName).map(([k, c]) => [k, c.name]));
const delBtn = (a, id, label) => id ? `<button class="btn dang" data-a="${a}" data-id="${esc(id)}">${label}</button>` : '<span></span>';
function rulesFields(r) {
  return `${field('cDisc', 'Descartes (até N regatas: descartes)', (r.discards || []).map(d => d.upTo + ':' + d.n).join(', '), 'placeholder="3:0, 8:1, 999:2"')}
    ${field('cA', 'Divisão A: CDL ≥', (r.divLimits || DEFAULT_RULES.divLimits).A, 'inputmode="decimal"')}${field('cB', 'Divisão B: CDL ≥', (r.divLimits || DEFAULT_RULES.divLimits).B, 'inputmode="decimal"')}
    ${field('cMin', 'Mínimo de barcos para abrir subclasse', r.minBoats || '', 'inputmode="numeric" placeholder="sem mínimo"')}</div>
    <div class="small muted">Subclasses a classificar:</div><div class="row">${['A', 'B', 'C', 'SB'].concat((r.groups || []).filter(d => !['A', 'B', 'C', 'SB'].includes(d))).map(d => `<label class="row small"><input type="checkbox" class="cDiv" value="${esc(d)}" ${(r.groups || []).includes(d) ? 'checked' : ''}> ${d === 'SB' ? 'Sportboats (SB)' : 'ORC ' + esc(d)}</label>`).join('')}</div>
    <label class="row small" style="margin-top:4px;flex-wrap:nowrap;align-items:flex-start"><input type="checkbox" id="cABC" ${r.abcGroup ? 'checked' : ''}> <span><b>Geral ORC Cruzeiros</b> — classificação conjunta das subclasses A, B e C (sem os Sportboats)</span></label>
    <label class="row small" style="margin-top:4px;flex-wrap:nowrap;align-items:flex-start"><input type="checkbox" id="cOpen" ${r.openGroup ? 'checked' : ''}> <span><b>ORC Open</b> — barcos sem certificado ORC próprio válido para o ano do evento (copiado, derivado, manual ou de outro ano) saem das divisões e formam o grupo ORC Open</span></label>
    <div class="small muted">Classificações por classe (monotipias):</div><div class="row">${Object.entries(S.classes).map(([k, cl]) => `<label class="row small"><input type="checkbox" class="cCls" value="${esc(k)}" ${(r.classGroups || []).includes(k) ? 'checked' : ''}> ${esc(cl.name)}</label>`).join('') || '<span class="small muted">Sem classes definidas.</span>'}</div>`;
}
function readRules() {
  return {
    discards: v('cDisc').split(',').map(s => s.split(':').map(Number)).filter(p => p.length === 2 && !p.some(isNaN)).map(([u, n]) => ({ upTo: u, n })).sort((x, y) => x.upTo - y.upTo),
    divLimits: { A: Number(v('cA').replace(',', '.')), B: Number(v('cB').replace(',', '.')) },
    groups: [...document.querySelectorAll('.cDiv:checked')].map(x => x.value),
    abcGroup: !!($('#cABC') && $('#cABC').checked),
    minBoats: Number(v('cMin')) > 1 ? Math.round(Number(v('cMin'))) : 0,
    classGroups: [...document.querySelectorAll('.cCls:checked')].map(x => x.value),
    openGroup: !!($('#cOpen') && $('#cOpen').checked),
  };
}
function openChampForm(id) {
  const c = id ? S.champs[id] : Object.assign({ name: '', season: '', clubId: '', dateFrom: today(), dateTo: '' }, clone(DEFAULT_RULES));
  dialog(id ? 'Definições do campeonato' : 'Novo campeonato', `<div class="grid-f">${field('cName', 'Nome', c.name)}${field('cSeason', 'Época', c.season, 'placeholder="2026/27"')}${sel('cClub', 'Clube organizador', c.clubId, clubOpts())}
    ${field('cFrom', 'Data de início', c.dateFrom || '', 'type="date"')}${field('cTo', 'Data de fim', c.dateTo || '', 'type="date"')}
    ${rulesFields(c)}
    <div class="row spread">${delBtn('champDel', id, 'Apagar campeonato')}<button class="btn pri" data-a="champSave" data-id="${esc(id || '')}">Gravar</button></div>`);
}
// data por omissão de uma prova nova: hoje, se estiver dentro do campeonato; senão o início do campeonato
function defDay(cid) { const c = S.champs[cid] || {}, d = today(); return !c.dateFrom || (d >= c.dateFrom && d <= (c.dateTo || d)) ? d : c.dateFrom; }
function openEventForm(id, champId) {
  champId = champId || ctxId();
  const e = id ? S.events[id] : { name: '', champ: champId || '', clubId: champId && S.champs[champId] ? S.champs[champId].clubId : '', dateFrom: defDay(champId), dateTo: defDay(champId), venue: '', entries: [] };
  const champOpts = Object.entries(S.champs).map(([k, c]) => [k, c.name]);
  dialog(id ? 'Editar prova' : 'Nova prova', `<div class="grid-f">${field('eName', 'Nome da prova', e.name)}${sel('eChamp', 'Campeonato', e.champ || '', champOpts)}
    ${field('eFrom', 'Data de início', e.dateFrom, 'type="date"')}${field('eTo', 'Data de fim', e.dateTo, 'type="date"')}
    ${sel('eClub', 'Clube organizador', e.clubId, clubOpts())}${field('eVenue', 'Local', e.venue, 'placeholder="ex.: Ria Formosa"')}</div>
    <div class="small muted">Descartes e divisões seguem as definições do campeonato.</div>
    <div class="row spread">${delBtn('eventDel', id, 'Apagar prova')}<button class="btn pri" data-a="eventSave" data-id="${esc(id || '')}">Gravar</button></div>`);
}
function openRaceForm(id, eventId) {
  const r = id ? S.races[id] : { event: eventId, date: (S.events[eventId] || {}).dateFrom || today(), start: '', system: 'ToT_CL', status: 'provisoria', finishes: [] };
  const evOpts = Object.entries(S.events).sort((a, b) => (b[1].dateFrom || '').localeCompare(a[1].dateFrom || '')).map(([k, e]) => [k, e.name + (e.champ && S.champs[e.champ] ? ' · ' + S.champs[e.champ].name : '')]);
  dialog(id ? 'Editar regata' : 'Nova regata', `<div class="grid-f">
    ${field('rName', 'Nome da regata (opcional)', r.name, 'placeholder="vazio = nome da prova"')}${sel('rEvent', 'Prova', r.event, evOpts)}
    ${field('rDate', 'Data', r.date, 'type="date"')}${field('rStart', 'Hora da largada (opcional — lida da folha)', r.start || '', 'placeholder="hh:mm:ss"')}
    ${sel('rSys', 'Sistema de pontuação', r.system, Object.entries(E.SYSTEMS))}${field('rDist', 'Distância do percurso (NM, para ToD — opcional, lida da folha)', r.distance || '', 'inputmode="decimal"')}
    ${sel('rLimMode', 'Tempo limite (IdR)', r.timeLimit && !r.timeLimitDur ? 'abs' : 'dur', [['dur', 'Duração após a largada'], ['abs', 'Hora limite de chegada']])}${field('rLim', 'Tempo limite', r.timeLimitDur || r.timeLimit || '', 'placeholder="h:mm (ex.: 4:00) ou hh:mm"')}${sel('rStatus', 'Estado', r.status || 'provisoria', [['provisoria', 'Provisória'], ['final', 'Final']])}</div>
    <div class="row spread">${delBtn('raceDel', id, 'Apagar regata')}<button class="btn pri" data-a="raceSave" data-id="${esc(id || '')}">Gravar</button></div>`);
}
function openEntriesForm(eid) {
  const e = S.events[eid];
  S.edit = { kind: 'entries', id: eid, set: new Set(e.entries || []), init: new Set(e.entries || []) };
  drawEntries();
}
function drawEntries() {
  const ed = S.edit, q = norm(ed.q || '');
  const raced = new Set(eventRaces(ed.id).flatMap(r => (r.finishes || []).map(f => f.boatId)));
  const list = Object.entries(S.boats).filter(([, b]) => !q || norm(b.name + b.sail + b.type + skipperName(b.skipperId)).includes(q)).sort((a, b) => (ed.init.has(b[0]) - ed.init.has(a[0])) || byName(a, b));
  const others = champEvents(S.events[ed.id].champ).filter(([eid, e]) => eid !== ed.id && (e.entries || []).length);
  const rows = list.map(([id, b]) => `<label class="item" style="cursor:pointer"><input type="checkbox" class="entChk" value="${esc(id)}" ${ed.set.has(id) ? 'checked' : ''} ${raced.has(id) && ed.set.has(id) ? 'disabled title="Tem resultados nesta prova"' : ''}><div class="grow"><div class="title">${esc(b.name)}</div><div class="meta">${esc(boatSub(b))}${b.skipperId ? ' · ' + esc(skipperName(b.skipperId)) : ''}${raced.has(id) ? ' · com resultados' : ''}</div></div></label>`).join('');
  dialog('Inscrições · ' + S.events[ed.id].name, `<div class="row spread"><span class="small muted">${ed.set.size} inscritos</span><button class="btn sm" data-a="newBoat" data-e="${esc(ed.id)}">+ Novo barco</button></div>
    <div class="small muted">Só os barcos marcados entram nesta prova (classificações, chegadas e leitura da folha).</div>
    ${others.length ? `<div class="row"><select id="entCopy" style="flex:1;padding:7px;border:1px solid var(--line);border-radius:8px;background:var(--bg)">${others.map(([eid, e]) => `<option value="${esc(eid)}">${esc(e.name)} (${e.entries.length})</option>`).join('')}</select><button class="btn sm" data-a="entCopy">Copiar inscritos</button></div>` : ''}
    <input id="entQ" value="${esc(ed.q || '')}" placeholder="Procurar barco na base de dados" style="padding:9px;border:1px solid var(--line);border-radius:8px;background:var(--bg)">
    <div class="list">${rows || '<div class="small muted">Nenhum barco.</div>'}</div>
    <div class="row spread"><button class="btn" data-a="finCancel">Cancelar</button><button class="btn pri" data-a="entriesSave">Gravar inscrições</button></div>`);
  $('#dlgB').onchange = ev => { if (ev.target.classList.contains('entChk')) { ev.target.checked ? ed.set.add(ev.target.value) : ed.set.delete(ev.target.value); } };
  $('#dlgB').oninput = ev => { if (ev.target.id === 'entQ') { ed.q = ev.target.value; const pos = ev.target.selectionStart; drawEntries(); const i = $('#entQ'); i.focus(); i.setSelectionRange(pos, pos); } };
}
function findSkipper(name) { const n = norm(name); return n ? (Object.entries(S.skippers).find(([, x]) => norm(x.name) === n) || [null])[0] : null; }
function openBoatForm(id, enterEvent) {
  const b = id ? S.boats[id] : { name: '', certs: [], clubId: '', skipperId: '' };
  const isNew = !id, needCert = isNew || (!b.classRef && !(b.certs || []).length);
  dialog(id ? 'Editar barco' : 'Novo barco', `<div class="grid-f">${field('bName', 'Nome', b.name)}${field('bSponsor', 'Patrocinador (opcional)', b.sponsor || '', 'placeholder="aparece como NOME | Patrocinador"')}${field('bSail', 'Número de vela', b.sail, 'placeholder="ex.: POR 1234"')}${field('bType', 'Tipo / modelo', b.type, 'placeholder="ex.: First 31.7"')}
    ${sel('bClub', 'Clube do barco', b.clubId, clubOpts())}
    ${field('bSkipName', 'Skipper habitual — vale em todos os eventos', skipperName(b.skipperId), 'list="skList" autocomplete="off"')}<datalist id="skList">${Object.values(S.skippers).sort((x, y) => x.name.localeCompare(y.name)).map(x => `<option value="${esc(x.name)}">${esc(clubShort(x.clubId))}</option>`).join('')}</datalist></div>
    <div class="small muted" id="skHint"></div>${id ? '<div class="small muted">Para mudar o skipper só numa prova, use ✎ em Frota → Inscritos.</div>' : ''}
    <div class="grid-f" id="newSk" hidden>${field('skLic', 'Nº licença desportiva do novo skipper (opcional)', '')}${sel('skClub', 'Clube do skipper', b.clubId, clubOpts())}</div>
    ${needCert ? '<div class="card" style="padding:10px"><h3>Certificado</h3><div class="small muted">Procura automática na base ORC (certificados ativos) pelo nome, vela e modelo.</div><div id="certPick" class="list"></div></div>' : ''}
    <details><summary class="small">Mais opções</summary><div class="grid-f" style="margin-top:8px">${field('bAka', 'Outros nomes (separados por vírgula)', (b.aka || []).join(', '))}
    ${sel('bDiv', 'Divisão', b.div || '', [['', 'Automática (CDL)'], 'A', 'B', 'C', 'SB'])}${sel('bCls', 'Monotipia (rating da classe)', b.classRef || '', [['', '— não —']].concat(Object.entries(S.classes).map(([k, c]) => [k, c.name])))}
    <label class="f" for="bNote" style="flex-basis:100%">Notas<textarea id="bNote" rows="2">${esc(b.note || '')}</textarea></label></div></details>
    <div class="row spread">${delBtn('boatDel', id, 'Apagar barco')}<button class="btn pri" data-a="boatSave" data-id="${esc(id || '')}" data-e="${esc(enterEvent || '')}">Gravar</button></div>`);
  const skHint = () => {
    const nm = v('bSkipName'), sid = findSkipper(nm);
    $('#newSk').hidden = !nm || !!sid;
    $('#skHint').textContent = !nm ? '' : sid ? `Skipper existente: ${S.skippers[sid].name}${S.skippers[sid].clubId ? ' (' + clubShort(S.skippers[sid].clubId) + ')' : ''}${S.skippers[sid].license ? ' · licença ' + S.skippers[sid].license : ''}` : 'Skipper novo: será criado ao gravar.';
  };
  $('#bSkipName').oninput = skHint; skHint();
  if (!needCert) return;
  let timer = null, touched = false;
  const draw = () => {
    const box = $('#certPick'); if (!box) return;
    const prev = touched ? (document.querySelector('input[name=certPick]:checked') || {}).value : null;
    const { own, weak, model } = certMatches(v('bName'), v('bSail'), v('bType'));
    const opt = (r, k, label) => `<label class="item" style="cursor:pointer"><input type="radio" name="certPick" value="${k}:${esc(r[10])}"><div class="grow">${catLine(r)}</div><span class="chip ${k === 'orc' ? 'k-orc' : 'k-copiado'}">${label}</span></label>`;
    box.innerHTML = (own.length ? `<div class="small"><b>Certificado próprio encontrado</b> (mesma vela, ou mesmo nome e modelo)</div>${own.map(r => opt(r, 'orc', 'próprio')).join('')}` : (v('bName').length >= 3 || v('bSail').length >= 3 ? '<div class="small muted">Sem certificado ativo deste barco (pode ser de anos anteriores: Sailor Services).</div>' : ''))
      + (weak.length ? `<div class="small" style="margin-top:6px"><b>Mesmo nome, mas vela ou modelo diferentes</b> — confirme se é o mesmo barco</div>${weak.map(r => opt(r, 'orc', 'verificar')).join('')}` : '')
      + (model.length ? `<div class="small" style="margin-top:6px"><b>Mesmo modelo</b> — copiar como referência</div>${model.map(r => opt(r, 'copiado', 'copiar')).join('')}` : '')
      + `<label class="item" style="cursor:pointer"><input type="radio" name="certPick" value="none"><div class="grow"><div class="title">Sem certificado por agora</div><div class="meta">Adicione depois na página do barco (manual ou Sailor Services).</div></div></label>`;
    const want = prev && box.querySelector(`input[value="${CSS.escape(prev)}"]`) ? prev : own.length ? `orc:${own[0][10]}` : 'none';
    const el = box.querySelector(`input[value="${CSS.escape(want)}"]`); if (el) el.checked = true;
  };
  const later = () => { clearTimeout(timer); timer = setTimeout(draw, 250); };
  ['bName', 'bSail', 'bType'].forEach(k => { $('#' + k).addEventListener('input', later); });
  $('#certPick').addEventListener('change', () => { touched = true; });
  $('#certPick').innerHTML = '<div class="small muted">A carregar a base ORC…</div>';
  loadCatalog().then(draw);
}
function openSkipperForm(id) {
  const s = id ? S.skippers[id] : { name: '', clubId: '', license: '' };
  dialog(id ? 'Editar skipper' : 'Novo skipper', `<div class="grid-f">${field('sName', 'Nome', s.name)}${sel('sClub', 'Clube', s.clubId, clubOpts())}${field('sLic', 'Nº licença desportiva (opcional)', s.license)}</div>
    <div class="row spread">${delBtn('skipperDel', id, 'Apagar skipper')}<button class="btn pri" data-a="skipperSave" data-id="${esc(id || '')}">Gravar</button></div>`);
}
function openClubForm(id) {
  const c = id ? S.clubs[id] : { name: '', short: '' };
  S.edit = { kind: 'club', logo: c.logo || '' };
  dialog(id ? 'Editar clube' : 'Novo clube', `<div class="grid-f">${field('clName', 'Nome completo', c.name, 'placeholder="ex.: Clube Naval de Tavira"')}${field('clShort', 'Sigla', c.short, 'placeholder="ex.: CNTavira"')}</div>
    <div class="row" style="align-items:center"><span id="clLogoPrev">${c.logo ? `<img class="clogo big" src="${esc(c.logo)}" alt="">` : '<span class="small muted">Sem logótipo (usa as iniciais)</span>'}</span>
      <label class="btn sm" for="clLogo">${c.logo ? 'Trocar logótipo' : 'Escolher logótipo'}</label><input id="clLogo" type="file" accept="image/*" hidden>
      <button class="btn sm dang" data-a="clLogoDel" ${c.logo ? '' : 'hidden'}>Remover</button></div>
    <div class="small muted">Use o ficheiro oficial do clube (PNG com fundo transparente fica melhor). A imagem é reduzida a um ícone pequeno.</div>
    <div class="row spread">${delBtn('clubDel', id, 'Apagar clube')}<button class="btn pri" data-a="clubSave" data-id="${esc(id || '')}">Gravar</button></div>`);
}

/* ---------- certificados ---------- */
function openCertForm(boatId, tab) {
  tab = tab || 'orc';
  const tabs = [['orc', 'Pesquisar ORC'], ['manual', 'Manual'], ['deriv', 'Derivado']];
  let body = '';
  if (tab === 'orc') body = `<div class="info small">Certificados ORC ativos de todos os países (base de dados ORC, atualizada a ${esc(S.catalog ? S.catalog.built : '…')}). Para anos anteriores use o Sailor Services e introduza à mão.</div>
     <input id="catQ" placeholder="Nome, número de vela ou modelo (ex.: Hanse 400)" style="padding:9px;border:1px solid var(--line);border-radius:8px;background:var(--bg)">
     ${field('cFrom', (S.boats[boatId].certs || []).length ? 'Válido a partir de (vazio = dia seguinte à emissão)' : 'Válido a partir de (vazio = 1 de janeiro do ano do certificado)', '', 'type="date"')}<div id="catRes" class="list"></div>`;
  else if (tab === 'manual') body = `<div class="grid-f">${field('mFrom', 'Válido a partir de', today(), 'type="date"')}${sel('mKind', 'Tipo', 'manual', [['orc', 'Certificado ORC próprio'], ['teste', 'Certificado de teste'], ['copiado', 'Copiado de barco semelhante'], ['manual', 'Atribuído manualmente']])}
     ${field('mCL', 'ToT costeiro', '', 'inputmode="decimal"')}${field('mWL', 'ToT barl./sotav.', '', 'inputmode="decimal"')}${field('mTodCL', 'ToD costeiro (s/NM)', '', 'inputmode="decimal"')}${field('mTodWL', 'ToD barl./sotav. (s/NM)', '', 'inputmode="decimal"')}
     ${field('mGPH', 'GPH (s/NM)', '', 'inputmode="decimal"')}${field('mCDL', 'CDL', '', 'inputmode="decimal"')}${field('mYear', 'Ano do certificado', '', 'inputmode="numeric" placeholder="ex.: 2016"')}${field('mSrc', 'Origem (barco, país, ano)', '')}</div>
     <div class="small muted">Se só tiver o ToD, a app calcula o ToT = 600 ÷ ToD. Certificados até 2018 imprimiam o ToT barl./sotav. na escala antiga (675 ÷ ToD): indicando o ano, a app converte-o automaticamente para a escala atual (× 600/675). O certificado é usado até o barco ter um certificado mais recente.</div>
     <button class="btn pri" data-a="certManual" data-b="${esc(boatId)}">Adicionar certificado</button>`;
  else {
    const refs = Object.entries(S.boats).filter(([k]) => k !== boatId).sort(byName);
    body = `<div class="small muted">Aplica um fator a todos os valores do certificado de um barco de referência (fator = ToT costeiro pretendido ÷ ToT costeiro da referência). Ex.: Titã a partir do Cidade de Faro.</div>
     <div class="grid-f">${sel('dRef', 'Barco de referência', '', refs.map(([k, b]) => [k, b.name]))}${field('dTarget', 'ToT costeiro pretendido', '', 'inputmode="decimal"')}${field('dFrom', 'Válido a partir de', today(), 'type="date"')}</div>
     <button class="btn pri" data-a="certDeriv" data-b="${esc(boatId)}">Calcular e adicionar</button>`;
  }
  const qd = S.certQueue && S.certQueue.ids[S.certQueue.i] === boatId ? S.certQueue : null;
  dialog('Novo certificado · ' + S.boats[boatId].name, `${qd ? `<div class="info row spread" style="align-items:center"><span>Sem certificado: <b>${qd.i + 1} de ${qd.ids.length}</b> · ${esc(S.boats[boatId].type || 'modelo desconhecido')}${S.boats[boatId].sail ? ' · ' + esc(S.boats[boatId].sail) : ''}</span><span class="row"><button class="btn sm" data-a="certSkip">Saltar</button><button class="btn sm" data-a="certStop">Parar</button></span></div>` : ''}<div class="tabs">${tabs.map(([k, t]) => `<button data-a="certTab" data-b="${esc(boatId)}" data-k="${k}" class="${k === tab ? 'on' : ''}">${t}</button>`).join('')}</div>${body}`);
  if (tab === 'orc') loadCatalog().then(() => { const q = $('#catQ'); if (!q) return; q.value = S.boats[boatId].name; q.oninput = () => catSearch(boatId); catSearch(boatId); q.focus(); });
}
async function loadCatalog() {
  if (S.catalog) return S.catalog;
  try { S.catalog = await fetch('data/orc_catalog.json').then(r => r.json()); } catch (_) { toast('Não foi possível carregar a base ORC.'); S.catalog = { rows: [], fields: [] }; }
  return S.catalog;
}
function catSearch(boatId) {
  const q = norm($('#catQ').value); const out = $('#catRes'); if (!out) return;
  if (q.length < 3) { out.innerHTML = '<div class="small muted">Escreva pelo menos 3 caracteres.</div>'; return; }
  const hits = S.catalog.rows.filter(r => norm(r[0]).includes(q) || norm(r[1]).includes(q) || norm(r[2]).includes(q)).slice(0, 60);
  const b = S.boats[boatId] || {}, refs = new Set(hits.map(r => r[10]));
  const model = certMatches('', '', b.type).model.filter(r => !refs.has(r[10]));
  const line = r => `<div class="item"><div class="grow">${catLine(r)}</div>
    <div class="row" style="flex-direction:column;align-items:stretch"><button class="btn sm pri" data-a="catUse" data-b="${esc(boatId)}" data-ref="${esc(r[10])}" data-k="orc">Próprio</button><button class="btn sm" data-a="catUse" data-b="${esc(boatId)}" data-ref="${esc(r[10])}" data-k="copiado">Copiar</button></div></div>`;
  out.innerHTML = (hits.map(line).join('') || '<div class="small muted">Nenhum certificado ativo com este nome ou vela. Veja os barcos do mesmo modelo abaixo, ou procure no Sailor Services (anos anteriores) e use o separador Manual.</div>')
    + (model.length ? `<h3 style="margin-top:8px">Mesmo modelo (${esc(b.type)}) — para copiar</h3>${model.map(line).join('')}` : '');
}
/* Correspondências na base ORC (certificados ativos, sobretudo 2026):
   own = o próprio (mesma vela, ou mesmo nome e mesmo modelo); weak = mesmo nome mas vela/modelo diferente
   (a verificar, nunca escolhido automaticamente); model = mesmo modelo (para copiar). */
const digits = x => String(x || '').replace(/\D/g, '');
function certMatches(name, sail, type) {
  const rows = (S.catalog && S.catalog.rows) || [];
  const n = norm(name), sl = norm(sail), sd = digits(sail), ty = norm(type);
  const rank = (a, b) => ((b[3] === 'POR') - (a[3] === 'POR')) || String(b[5]).localeCompare(String(a[5]));
  const sailHit = r => sl.length >= 3 && (norm(r[1]) === sl || (sd.length >= 3 && digits(r[1]) === sd && (!/[A-Z]/.test(sl.replace(/\d/g, '')) || norm(r[1]).startsWith(sl.replace(/\d.*/, '')))));
  const sameType = r => ty.length >= 3 && norm(r[2]).length >= 2 && (norm(r[2]) === ty || norm(r[2]).includes(ty) || ty.includes(norm(r[2])));
  const nameHit = r => n.length >= 3 && norm(r[0]) === n;
  const own = rows.filter(r => sailHit(r) || (nameHit(r) && !sl && sameType(r))).sort(rank).slice(0, 10);
  const ownRefs = new Set(own.map(r => r[10]));
  const weak = rows.filter(r => !ownRefs.has(r[10]) && nameHit(r)).sort(rank).slice(0, 10);
  weak.forEach(r => ownRefs.add(r[10]));
  const model = rows.filter(r => !ownRefs.has(r[10]) && sameType(r)).sort(rank).slice(0, 15);
  return { own, weak, model };
}
function catCert(r, kind, from) {
  const c = { from: from || String(r[5]).slice(0, 4) + '-01-01', kind, ToT_CL: r[7], ToT_WL: r[8], CDL: r[6], ref: r[10], src: (kind === 'copiado' ? 'copiado de ' : '') + `${r[0]} ${r[1]} ${r[3]} ${String(r[5]).slice(0, 4)} ${r[4] === 'I' ? 'ORCi' : 'Club'} (${r[2]})` };
  if (r[11]) c.GPH = r[11];
  return c;
}
function catLine(r) {
  return `<div class="title">${esc(r[0])} <span class="chip">${esc(r[3])}</span> <span class="chip">${r[4] === 'I' ? 'ORCi' : 'Club'}</span>${r[9] ? ' <span class="chip div-SB">SB</span>' : ''}</div>
    <div class="meta">${esc(r[1])} · ${esc(r[2])} · emitido ${dPT(r[5])}</div><div class="meta num">ToT cost. ${fmt4(r[7])} · b/s ${fmt4(r[8])} · GPH ${fmt1(r[11])} · CDL ${r[6]}</div>`;
}
// "Resolver um a um": percorre os barcos sem certificado; devolve true se abriu o seguinte.
function certQueueNext(doneId) {
  const q = S.certQueue; if (!q || (doneId && q.ids[q.i] !== doneId)) return false;
  q.i++;
  if (q.i >= q.ids.length) { S.certQueue = null; toast('Fim da lista de barcos sem certificado.'); return false; }
  openCertForm(q.ids[q.i], 'orc'); return true;
}
async function addCert(boatId, cert) {
  const b = clone(S.boats[boatId]);
  b.certs = (b.certs || []).concat([cert]);
  if (await save('boats', boatId, b)) { toast('Certificado adicionado: ' + b.name + '.'); if (!certQueueNext(boatId)) closeDlg(); }
}

/* ---------- leitura da folha com o Claude ---------- */
async function readSheet(raceId) {
  const race = S.races[raceId], ev = S.events[race.event] || {};
  if (!SAMPLE) { toast('A leitura com o Claude não está disponível nesta vista.'); return; }
  if (!(ev.entries || []).length) { toast('Inscreva primeiro os barcos nesta prova.'); return; }
  const pid = (race.photos || []).slice(-1)[0];
  dialog('Ler folha com o Claude', '<div class="info">A ler a fotografia… pode demorar alguns segundos.</div>');
  try {
    const blob = await fetch('/_blob/' + pid).then(r => r.blob());
    const ids = ev.entries || [];
    const fleet = ids.filter(id => S.boats[id]).map(id => { const b = S.boats[id]; return `${id} | ${b.name} | ${(b.aka || []).concat(b.sponsor ? [b.sponsor] : []).join('/')} | ${b.sail || ''} | ${b.type || ''} | ${skipperName(skipperIn(id, race.event))}`; }).join('\n');
    const prompt = `És secretário de regata. Lê a folha de chegadas manuscrita da fotografia (regata "${raceTitle(race)}", largada ${race.start || 'desconhecida: lê-a da folha'}).
Devolve APENAS JSON com esta forma: {"start":"hh:mm:ss ou null","distance":"distância do percurso em milhas náuticas se estiver escrita na folha, senão null","finishes":[{"read":"nome como está escrito","boatId":"id da lista ou null","finish":"hh:mm:ss ou null","code":"FIN|DNF|DNS|RET|OCS|BFD|UFD|DSQ"}],"notes":"observações curtas em português"}
Regras: ordem = ordem de chegada. Os nomes podem estar escritos meia linha acima ou abaixo da hora: emparelha pela ordem. Usa a hora de chegada, não o tempo de regata. Barcos na zona de "desclassificados"/siglas recebem a sigla (code) e finish null. Ignora listas de verificação ao lado. Se a hora tiver só minutos e segundos, completa com a hora da linha anterior. A folha pode identificar o barco pelo nome, número de vela ou skipper.
Barcos inscritos (id | nome | outros nomes | vela | tipo | skipper):
${fleet}`;
    const res = await SAMPLE.json(prompt, { images: [blob], modelTier: 'complex' });
    const list = (res && res.finishes) || [];
    const prop = list.map(f => ({ boatId: S.boats[f.boatId] ? f.boatId : '', finish: f.finish || '', code: f.code || 'FIN', read: f.read || '' }));
    openFinishEditor(raceId, prop);
    const rs0 = res && res.start && E.secs(res.start) != null ? String(res.start) : '';
    if (rs0 && rs0 !== race.start) { S.edit.start = rs0; S.edit.startNote = race.start ? `Largada lida na folha: ${rs0} (antes: ${race.start}). Confirme.` : `Largada lida na folha: ${rs0}. Confirme.`; drawFinishEditor(); }
    else if (!race.start && !rs0) { S.edit.startNote = 'A folha não tem a hora de largada legível: escreva-a acima.'; drawFinishEditor(); }
    if (String(race.system || '').startsWith('ToD')) {
      const d0 = res && res.distance != null && Number(String(res.distance).replace(',', '.')) > 0 ? Number(String(res.distance).replace(',', '.')) : null;
      if (d0 && d0 !== Number(race.distance)) { S.edit.dist = String(d0).replace('.', ','); S.edit.startNote = (S.edit.startNote ? S.edit.startNote + ' ' : '') + `Distância lida na folha: ${S.edit.dist} NM${race.distance ? ' (antes: ' + race.distance + ')' : ''}. Confirme.`; drawFinishEditor(); }
      else if (!d0 && !race.distance) { S.edit.startNote = (S.edit.startNote ? S.edit.startNote + ' ' : '') + 'A folha não indica a distância: escreva-a acima.'; drawFinishEditor(); }
    }
    if (res && res.notes) $('#dlgB').insertAdjacentHTML('afterbegin', `<div class="info small">Notas da leitura: ${esc(res.notes)}${res.start ? ' · largada lida: ' + esc(res.start) : ''}. Confirme cada linha antes de gravar.</div>`);
  } catch (e) {
    dialog('Ler folha com o Claude', `<div class="warn">Não foi possível ler a folha (${esc(e.code || e.message || e)}). Introduza as chegadas à mão.</div>`);
  }
}
async function shrink(file) {
  try {
    const img = await createImageBitmap(file); const k = Math.min(1, 2000 / Math.max(img.width, img.height));
    const cv = document.createElement('canvas'); cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k);
    cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
    return await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.85));
  } catch (_) { return file; }
}

/* ---------- exportação ---------- */
function ctxName() { return S.champs[ctxId()].name; }
function standingsText(st, races, title) {
  let t = title + '\n' + '#  Barco'.padEnd(22) + 'Líq  Tot  ' + races.map((r, i) => 'R' + (i + 1)).join(' ') + '\n';
  st.table.forEach(r => { t += String(r.rank).padEnd(3) + boatLabelId(r.boatId, r.name).padEnd(19) + ptsF(r.net).padStart(4) + ptsF(r.total).padStart(5) + '  ' + r.cells.map(c => (c.disc ? '(' : '') + (c.code ? c.code + ' ' : '') + ptsF(c.pts) + (c.disc ? ')' : '')).join(' ') + '\n'; });
  return t;
}
function penaltyNote(st, rs, groupKey, rules) {
  const f = groupFilter(groupKey, rules);
  const per = [...new Set(rs.map(r => (r.entrants || []).filter(id => S.boats[id] && (!f || f(S.boats[id], id))).length + 1))];
  return per.length === 1 && per[0] === st.dnc
    ? `Penalizações (DNC, DNF, DNS, DSQ…): ${st.dnc} pontos`
    : `DNC: ${st.dnc} pontos · DNF, DNS, DSQ…: inscritos da prova + 1${per.length === 1 ? ` (${per[0]} pontos)` : ''}`;
}
/* ---------- exportar: campeonato, prova ou regata, com escolha das subclasses ---------- */
function expScope(kind, id) {
  if (kind === 'race') { const race = withEnt(id, S.races[id]), ev = S.events[race.event] || {}; return { kind, id, race, rules: rulesOfRace(race), title: raceTitle(race), sub: (champEvents(ev.champ).length > 1 || race.name ? ev.name : (S.champs[ev.champ] || {}).name) || '', races: [race] }; }
  if (kind === 'event') { const e = S.events[id]; return { kind, id, rules: rulesOfEvent(e), title: e.name, sub: (S.champs[e.champ] || {}).name || '', races: eventRaces(id) }; }
  const cid = id || ctxId(), c = S.champs[cid]; return { kind: 'champ', id: cid, rules: c, title: c.name, sub: '', races: champRaces(cid) };
}
function expSeries(sc, k) {
  if (sc.kind === 'event') return eventStandings(sc.id, k);
  const c = S.champs[sc.id], rs = champRaces(sc.id).filter(E.isScored);
  return { rs, rules: c, st: E.seriesStandings(rs, dbState(), { champ: c, filter: groupFilter(k, c), boats: champEntries(sc.id) }) };
}
function expRaceText(race, rules, k, label) {
  const { rows } = E.raceResults(race, dbState(), groupFilter(k, rules));
  return `${raceTitle(race)} — ${label} — ${dPT(race.date)} (${E.SYSTEMS[race.system]})\n` + rows.map(x => x.pending ? `·  ${boatLabelId(x.boatId, x.name)}  por calcular` : x.code ? `-  ${boatLabelId(x.boatId, x.name)}  ${x.code}  ${ptsF(x.pts)} pts` : `${x.pos}. ${boatLabelId(x.boatId, x.name)}  ${E.hms2(x.elapsed)}  corr ${E.hms2(x.corrected)}  ${ptsF(x.pts)} pts`).join('\n');
}
function openExport(kind, id) {
  const sc = expScope(kind, id), gs = groupsOf(sc.rules);
  const nScored = sc.races.filter(E.isScored).length;
  S.exp = { kind, id };
  dialog('Exportar · ' + sc.title, `<div class="small muted">Escolha as classificações a publicar. ${STATIC ? '' : 'O ficheiro HTML serve para imprimir, enviar ou publicar.'}</div>
    <div class="row spread small"><b>Subclasses / classificações</b><span><a href="#" data-a="expAll" data-v="1">todas</a> · <a href="#" data-a="expAll" data-v="0">nenhuma</a></span></div>
    <div class="list">${gs.map(g => `<label class="item" style="cursor:pointer"><input type="checkbox" class="expG" value="${esc(g.k)}" checked><div class="grow"><div class="title">${esc(g.t)}</div></div></label>`).join('')}</div>
    ${kind !== 'race' ? `<label class="row small" style="flex-wrap:nowrap;align-items:flex-start"><input type="checkbox" id="expRaces" ${kind === 'event' || champEvents(sc.id).length <= 1 ? 'checked' : ''}> <span>Incluir também os resultados de cada regata (${nScored} regata${nScored === 1 ? '' : 's'})</span></label>` : ''}
    <div class="row"><button class="btn" data-a="expTxt">Copiar texto</button>${DOWN || STATIC ? '<button class="btn" data-a="expHtml">HTML</button><button class="btn pri" data-a="expHtml" data-f="pdf">PDF</button>' : ''}</div>`);
}
function expChoice() {
  const ks = [...document.querySelectorAll('.expG:checked')].map(x => x.value), sc = expScope(S.exp.kind, S.exp.id);
  const gs = groupsOf(sc.rules).filter(g => ks.includes(g.k));
  return { sc, gs, races: S.exp.kind === 'race' || ($('#expRaces') && $('#expRaces').checked) };
}
// com uma só regata (e os resultados da regata incluídos) o total repete a regata: não se exporta
const expShowTotal = (sc, races) => sc.kind !== 'race' && !(races && sc.races.filter(E.isScored).length === 1);
function exportText() {
  const { sc, gs, races } = expChoice(); const out = [];
  if (expShowTotal(sc, races)) gs.forEach(g => { const { st, rs } = expSeries(sc, g.k); if (st.table.length) out.push(standingsText(st, rs, sc.title + ' — ' + g.t)); });
  if (races) sc.races.filter(E.isScored).forEach(r => gs.forEach(g => out.push(expRaceText(r, sc.rules, g.k, g.t))));
  return out.join('\n\n');
}
/* HTML exportado: um único ficheiro com filtros no topo (classificação total / regata e subclasse);
   mostra uma tabela de cada vez. Sem JavaScript ou ao imprimir, mostra todas as tabelas seguidas. */
function exportHTML() {
  const { sc, gs, races } = expChoice(), rules = sc.rules, scored = sc.races.filter(E.isScored);
  const secs = [], cols = [];
  if (expShowTotal(sc, races)) {
    const ct = 'Classificação ' + (sc.kind === 'event' ? 'da prova' : 'geral');
    gs.forEach(g => { const { st, rs } = expSeries(sc, g.k); if (st.table.length) secs.push({ c: 'T', g: g.k, html: `<h2>${ct}</h2><h3>${esc(g.t)}</h3>${standingsTable(st, rs, rules, { skipper: true }).replace(/<a [^>]*>|<\/a>/g, '')}<p class="small muted">${penaltyNote(st, rs, g.k, rules)}</p>` }); });
    if (secs.length) cols.push(['T', sc.kind === 'event' ? 'Total da prova' : 'Total']);
  }
  if (races) scored.forEach((r, i) => {
    const c = 'R' + (i + 1), head = `<h2>${sc.kind === 'race' ? '' : c + ' · '}${esc(raceTitle(r))}</h2><p class="small muted">${dPT(r.date)} · ${esc(E.SYSTEMS[r.system] || r.system)}${r.start ? ' · largada ' + esc(r.start) : ''}${r.distance ? ' · ' + esc(r.distance) + ' NM' : ''} · ${r.status === 'final' ? 'Final' : 'Provisória'}</p>`;
    let any = false;
    gs.forEach(g => { const { rows, pending } = E.raceResults(r, dbState(), groupFilter(g.k, rules)); if (rows.length) { any = true; secs.push({ c, g: g.k, html: `${head}<h3>${esc(g.t)}</h3><div class="scroll">${raceTable(r, rules, rows, pending, { skipper: true })}</div>` }); } });
    if (any) cols.push([c, sc.kind === 'race' ? raceTitle(r) : c]);
  });
  const usedG = gs.filter(g => secs.some(x => x.g === g.k));
  // filtros sem JavaScript (funcionam também na pré-visualização do iPhone, que não corre scripts):
  // botões de opção escondidos + CSS :has(); sem suporte para :has() mostra tudo seguido
  const cIdx = Object.fromEntries(cols.map(([k], n) => [k, n])), gIdx = Object.fromEntries(usedG.map((g, n) => [g.k, n]));
  const useC = cols.length > 1, useG = usedG.length > 1;
  const radios = (useC ? cols.map((c, n) => `<input type="radio" class="xr" name="xc" id="xc${n}"${n ? '' : ' checked'}>`).join('') : '') + (useG ? usedG.map((g, n) => `<input type="radio" class="xr" name="xg" id="xg${n}"${n ? '' : ' checked'}>`).join('') : '');
  const bar = (useC || useG) ? `<div class="xbar">${useC ? `<div class="tabs xc">${cols.map(([k, t], n) => `<label for="xc${n}">${esc(t)}</label>`).join('')}</div>` : ''}${useG ? `<div class="tabs xg">${usedG.map((g, n) => `<label for="xg${n}">${esc(g.t)}</label>`).join('')}</div>` : ''}</div>` : '';
  const sel = (ci, gi) => 'body' + (useC ? `:has(#xc${ci}:checked)` : '') + (useG ? `:has(#xg${gi}:checked)` : '');
  const have = new Set(secs.map(x => cIdx[x.c] + '-' + gIdx[x.g]));
  const filterCss = !(useC || useG) ? '' : `@supports selector(:has(a)){.xbar{display:block} .xb{display:none}
${[...have].map(k => { const [ci, gi] = k.split('-'); return `${sel(ci, gi)} .xb.s${ci}-${gi}{display:block}`; }).join('\n')}
${(useC ? cols : [[null]]).flatMap((c, ci) => (useG ? usedG : [null]).map((g, gi) => have.has(ci + '-' + gi) ? '' : `${sel(ci, gi)} #xmsg{display:block}`)).filter(Boolean).join('\n')}
${useC ? cols.map((c, n) => `body:has(#xc${n}:checked) label[for=xc${n}]`).join(',') + '{background:var(--ink);color:var(--bg);border-color:var(--ink)}' : ''}
${useG ? usedG.map((g, n) => `body:has(#xg${n}:checked) label[for=xg${n}]`).join(',') + '{background:var(--ink);color:var(--bg);border-color:var(--ink)}' : ''}}`;
  // logótipos dos clubes: cada imagem vai uma só vez (no CSS) em vez de em cada linha — ficheiro leve (abre no iPhone)
  const logos = [];
  const body = secs.map(x => `<section class="xb s${cIdx[x.c]}-${gIdx[x.g]}">${x.html}</section>`).join('')
    .replace(/<img class="clogo( big)?" src="(data:[^"]+)" alt="" title="([^"]*)">/g, (m, big, src, t) => { let i = logos.indexOf(src); if (i < 0) i = logos.push(src) - 1; return `<span class="clogo${big || ''} lg${i}" title="${t}"></span>`; });
  const logoCss = logos.map((u, i) => `.lg${i}{background:#fff url("${u}") center/contain no-repeat}`).join('\n');
  const nd = sc.kind === 'race' ? 0 : expSeries(sc, 'GERAL').st.nDiscards, now = new Date();
  const club = (S.clubs[(sc.kind === 'event' && S.events[sc.id].clubId) || rules.clubId] || {}).name || '';
  const css = Array.from(document.styleSheets).map(x => { try { return Array.from(x.cssRules).map(r => r.cssText).join('\n'); } catch (_) { return ''; } }).join('\n');
  const when = `${String(now.getDate()).padStart(2, '0')}/${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()} às ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const info = sc.kind === 'race' ? '' : `<p>${scored.length} regata${scored.length === 1 ? '' : 's'}${sc.kind === 'champ' || champEvents((S.events[sc.id] || {}).champ).length <= 1 ? ' · ' + (nd ? nd + ' descarte' + (nd > 1 ? 's' : '') : 'sem descartes') : ' · soma sem descartes'}</p>`;
  return `<!DOCTYPE html><html lang="pt-PT"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(sc.title)}</title><style>${css} body{padding:16px} .sticky{position:static} .exp-head{margin-bottom:12px} .exp-head .club{font-size:1.05rem;color:var(--muted);margin-top:2px} h2{margin-top:22px} footer{margin-top:24px;padding-top:10px;border-top:1px solid var(--line)}
.xbar{display:none;position:sticky;top:0;z-index:5;background:var(--bg,#fff);padding:8px 0;border-bottom:1px solid var(--line);margin-bottom:6px} .xbar .tabs{margin:4px 0} .xb h2{margin-top:14px} #xmsg{display:none}
.xr{position:absolute;opacity:0;pointer-events:none;width:0;height:0} .xbar label{border:1px solid var(--line);background:var(--surface);border-radius:99px;padding:5px 12px;font-size:.88rem;font-weight:600;white-space:nowrap;cursor:pointer;-webkit-user-select:none;user-select:none}
${filterCss}
@media print{.xb{display:block!important;break-inside:avoid-page} .xbar,#xmsg{display:none!important}}
${logoCss}</style></head><body>${radios}
<div class="exp-head"><h1>${esc(sc.title)}</h1>${sc.sub && sc.sub !== sc.title ? `<div class="club">${esc(sc.sub)}</div>` : ''}${club ? `<div class="club">${esc(club)}</div>` : ''}${info}</div>
${bar}${body || '<p>Sem resultados nas classificações escolhidas.</p>'}<p id="xmsg" class="muted">Sem barcos desta subclasse nesta classificação.</p>
<footer class="small muted">Publicado a ${when}</footer></body></html>`;
}
/* ---------- Entry List (lista de inscritos) ---------- */
// para publicação só há ORC (certificado oficial do próprio barco) ou Atribuído (copiado, derivado, manual, teste…).
// Monotipias (rating da classe): ORC se o barco tiver o seu certificado ORC oficial em vigor nessa data, senão Atribuído.
function certLabel(c, b, day) {
  if (!c) return '—';
  if ((c.kind || 'orc') === 'orc') return 'ORC';
  if (c.kind === 'classe') return (b.certs || []).some(x => (x.kind || 'orc') === 'orc' && (x.from || '0000') <= day) ? 'ORC' : 'Atribuído';
  return 'Atribuído';
}
const subLabel = d => d === 'OPEN' ? 'ORC Open' : d === 'SB' ? 'Sportboats' : d === '?' ? '—' : 'ORC ' + d;
function entryScope(kind, id) {
  if (kind === 'event') {
    const ev = S.events[id], champ = S.champs[ev.champ];
    return { kind, id, title: ev.name, sub: champ && champ.name !== ev.name ? champ.name : '', dates: evDates(ev), clubId: ev.clubId || (champ || {}).clubId, rules: rulesOfEvent(ev), ids: (ev.entries || []).filter(b => S.boats[b]), races: eventRaces(id), day: ev.dateFrom || today(), frozen: ev.frozen || null, eid: id };
  }
  const c = S.champs[id];
  return { kind: 'champ', id, title: c.name, sub: '', dates: c.dateFrom ? evDates(c) : '', clubId: c.clubId, rules: c, ids: champEntries(id).filter(b => S.boats[b]), races: champRaces(id), day: defDay(id), frozen: null, eid: null };
}
function entrySystems(sc) { const used = new Set(sc.races.map(r => r.system)); return Object.keys(E.SYSTEMS).filter(k => used.has(k)); }
function entryRows(sc, k, opts) {
  const f = groupFilter(k, sc.rules), sys = opts.hcp ? entrySystems(sc) : [];
  const rows = sc.ids.filter(id => !f || f(S.boats[id], id)).map(id => {
    const b = S.boats[id], fz = sc.frozen && sc.frozen[id], src = fz ? { certs: fz } : b;
    const cert = E.certAt(src, sc.day, dbState());
    return { id, sail: b.sail || '', name: boatCase(b.name) + (b.sponsor ? ' | ' + b.sponsor : ''), bname: boatCase(b.name), sponsor: b.sponsor || '', type: modelCase(b.type), skipper: skipperName(skipperIn(id, sc.eid)), club: clubShort(b.clubId), sub: subLabel(divOf(b, sc.rules)), cert: certLabel(cert, b, sc.day),
      hcp: sys.map(s => { const r = E.ratingAt(src, sc.day, s, dbState()); return r ? (s.startsWith('ToT') ? fmt4(r.value) : fmt1(r.value)) : '—'; }) };
  });
  const by = opts.sort === 'sail' ? (x, y) => x.sail.localeCompare(y.sail, 'pt', { numeric: true }) || x.name.localeCompare(y.name) : opts.sort === 'sub' ? (x, y) => x.sub.localeCompare(y.sub) || x.name.localeCompare(y.name) : (x, y) => x.name.localeCompare(y.name, 'pt');
  return { sys, rows: rows.sort(by) };
}
const ENTRY_COLS = sys => ['#', 'N.º vela', 'Barco', 'Modelo', 'Skipper', 'Clube', 'Subclasse', 'Certificado'].concat(sys.map(s => s.replace('_', ' ').replace('CL', 'Costeiro').replace('WL', 'Barl./Sotav.')));
const entryLine = (r, i) => [i + 1, r.sail, r.name, r.type, r.skipper, r.club, r.sub, r.cert].concat(r.hcp);
function openEntryList(kind, id) {
  const sc = entryScope(kind, id), gs = groupsOf(sc.rules), sys = entrySystems(sc);
  S.entExp = { kind, id };
  dialog('Entry List · ' + sc.title, `<div class="small muted">${sc.ids.length} inscritos. Certificados copiados, derivados ou manuais aparecem como <b>Atribuído</b>.</div>
    <div class="row spread small"><b>Listas a incluir</b><span><a href="#" data-a="elAll" data-v="1">todas</a> · <a href="#" data-a="elAll" data-v="0">só a geral</a></span></div>
    <div class="list">${gs.map(g => `<label class="item" style="cursor:pointer"><input type="checkbox" class="elG" value="${esc(g.k)}" ${g.k === 'GERAL' ? 'checked' : ''}><div class="grow"><div class="title">${g.k === 'GERAL' ? 'Lista geral' : esc(g.t)}</div></div></label>`).join('')}</div>
    <label class="row small" style="flex-wrap:nowrap;align-items:flex-start"><input type="checkbox" id="elHcp" ${sys.length ? 'checked' : 'disabled'}> <span>Mostrar handicap ${sys.length ? '(' + sys.map(s => esc(E.SYSTEMS[s])).join(', ') + ')' : '— ainda não há regatas com sistema de abono escolhido'}</span></label>
    ${sel('elSort', 'Ordenar por', 'sub', [['sub', 'Subclasse e nome'], ['name', 'Nome do barco'], ['sail', 'N.º de vela']])}
    <div class="row"><button class="btn" data-a="elTxt">Copiar texto</button>${DOWN || STATIC ? '<button class="btn" data-a="elXlsx">Excel</button><button class="btn" data-a="elHtml">HTML</button><button class="btn pri" data-a="elHtml" data-f="pdf">PDF</button>' : ''}</div>`);
}
function entryChoice() {
  const sc = entryScope(S.entExp.kind, S.entExp.id), ks = [...document.querySelectorAll('.elG:checked')].map(x => x.value);
  const opts = { hcp: !!($('#elHcp') && $('#elHcp').checked), sort: v('elSort') || 'sub' };
  return { sc, opts, lists: groupsOf(sc.rules).filter(g => ks.includes(g.k)).map(g => Object.assign({ t: g.k === 'GERAL' ? 'Lista geral' : g.t }, entryRows(sc, g.k, opts))).filter(l => l.rows.length) };
}
function entryText() {
  const { sc, lists } = entryChoice();
  return lists.map(l => `${sc.title} — Entry List — ${l.t}\n` + l.rows.map((r, i) => entryLine(r, i).filter((x, j) => j !== 0).join(' · ').replace(/^/, (i + 1) + '. ')).join('\n')).join('\n\n');
}
function entryHTML() {
  const { sc, lists } = entryChoice(), now = new Date(), club = (S.clubs[sc.clubId] || {}).name || '';
  const css = Array.from(document.styleSheets).map(x => { try { return Array.from(x.cssRules).map(r => r.cssText).join('\n'); } catch (_) { return ''; } }).join('\n');
  const when = `${String(now.getDate()).padStart(2, '0')}/${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()} às ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const tables = lists.map(l => `<h2>${esc(l.t)} <span class="small muted">(${l.rows.length})</span></h2><div class="scroll"><table><thead><tr>${ENTRY_COLS(l.sys).map((c, j) => `<th${j === 0 || j > 7 ? ' class="n"' : ''}>${esc(c)}</th>`).join('')}</tr></thead><tbody>${l.rows.map((r, i) => `<tr>${entryLine(r, i).map((x, j) => j === 2 ? `<td class="boat">${esc(r.bname)}${r.sponsor ? `<span class="spons"> | ${esc(r.sponsor)}</span>` : ''}</td>` : `<td${j === 0 || j > 7 ? ' class="n"' : ''}>${esc(x)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`).join('');
  return `<!DOCTYPE html><html lang="pt-PT"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(sc.title)} · Entry List</title><style>${css} body{padding:16px} h2{margin-top:20px} td.n,td.boat,td:nth-child(2){white-space:nowrap} td.boat{font-weight:700} th,td{padding:5px 6px} table{font-size:.86rem;width:100%} footer{margin-top:24px;padding-top:10px;border-top:1px solid var(--line)} @page{size:A4 landscape;margin:12mm} @media print{.scroll{overflow:visible} body{padding:0} table{font-size:10.5px}}</style></head><body>
<div><h1>${esc(sc.title)}</h1>${sc.sub ? `<div class="muted">${esc(sc.sub)}</div>` : ''}${club ? `<div class="muted">${esc(club)}</div>` : ''}<p><b>Entry List</b>${sc.dates ? ' · ' + esc(sc.dates) : ''} · ${sc.ids.length} inscritos</p></div>
${tables || '<p>Sem inscritos nas listas escolhidas.</p>'}
<footer class="small muted">Certificado "Atribuído" = rating atribuído pela organização. Publicado a ${when}</footer></body></html>`;
}
async function entryXLSX() {
  if (!window.XLSX) await loadScript('https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js');
  const { sc, lists } = entryChoice(), wb = XLSX.utils.book_new(), used = new Set();
  lists.forEach(l => {
    let n = l.t.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Lista'; while (used.has(n)) n = n.slice(0, 28) + ' ' + used.size; used.add(n);
    const ws = XLSX.utils.aoa_to_sheet([[sc.title + ' — Entry List — ' + l.t], []].concat([ENTRY_COLS(l.sys)], l.rows.map(entryLine)));
    ws['!cols'] = ENTRY_COLS(l.sys).map((c, j) => ({ wch: [4, 11, 20, 22, 22, 11, 12, 11][j] || 12 }));
    XLSX.utils.book_append_sheet(wb, ws, n);
  });
  return XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
}
/* PDF: o mesmo HTML exportado é desenhado num iframe escondido e convertido com html2pdf (A4 horizontal).
   No PDF saem todas as tabelas seguidas (os filtros do HTML só funcionam no ficheiro HTML). */
const H2P = 'https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.10.1/html2pdf.bundle.min.js';
async function htmlToPdf(html) {
  if (!window.html2pdf) await loadScript(H2P);
  const f = document.createElement('iframe');
  f.style.cssText = 'position:fixed;left:-12000px;top:0;width:1120px;height:800px;border:0;visibility:hidden';
  document.body.appendChild(f);
  try {
    await new Promise(ok => { f.onload = ok; f.srcdoc = html.replace(/<script[\s\S]*?<\/script>/gi, ''); });
    const d = f.contentDocument;
    d.querySelectorAll('.xbar,#xmsg,.xr').forEach(e => e.remove());
    const st = d.createElement('style'); st.textContent = '.xb{display:block!important}'; d.head.appendChild(st);
    d.documentElement.style.background = d.body.style.background = '#fff';
    d.querySelectorAll('.scroll').forEach(e => { e.style.overflow = 'visible'; });
    // logótipos dos clubes (no HTML vão como fundo CSS) passam a imagens, que o conversor desenha sempre
    d.querySelectorAll('span.clogo[class*="lg"]').forEach(e => { const m = (f.contentWindow.getComputedStyle(e).backgroundImage || '').match(/url\("?(.*?)"?\)$/); if (m) { const i = d.createElement('img'); i.className = 'clogo'; i.src = m[1]; e.replaceWith(i); } });
    if (d.fonts && d.fonts.ready) await d.fonts.ready;
    // largura real do conteúdo: a página PDF ajusta-se a ela (tabelas largas não ficam cortadas)
    const w = Math.max(1120, d.documentElement.scrollWidth, d.body.scrollWidth); f.style.width = w + 'px';
    await new Promise(r => setTimeout(r, 50));
    // folha com as proporções de A4 horizontal mas com a largura exata do conteúdo: o html2pdf calcula
    // as quebras de página na mesma escala em que desenha (antes a última linha de cada página ficava esticada)
    const mmW = w * 25.4 / 96 + 16;
    return await window.html2pdf().set({
      margin: [8, 8, 10, 8], image: { type: 'jpeg', quality: 0.85 },
      html2canvas: { scale: 1.6, useCORS: true, backgroundColor: '#ffffff' },
      jsPDF: { unit: 'mm', format: [mmW, mmW * 210 / 297], orientation: 'landscape' },
      pagebreak: { mode: ['css', 'legacy'], avoid: ['tr', 'h2', 'h3', '.exp-head'] }
    }).from(d.body).outputPdf('blob');
  } finally { f.remove(); }
}
async function saveAs(name, html, fmt) {
  if (fmt !== 'pdf') return saveFile(name + '.html', html, 'text/html');
  toast('A preparar o PDF…');
  let blob; try { blob = await htmlToPdf(html); } catch (e) { toast('Não foi possível criar o PDF (' + (e.message || e) + ').'); return false; }
  return saveFile(name + '.pdf', blob, 'application/pdf');
}
async function saveFile(name, data, mime) {
  if (STATIC) { downloadFile(name, data, mime); return true; }
  try { await DOWN.save({ filename: name, data }); return true; } catch (e) { if (!e || e.code !== 'declined') toast('Não foi possível guardar (' + ((e && (e.code || e.message)) || 'erro') + ').'); return false; }
}
async function copy(text) { try { await navigator.clipboard.writeText(text); toast('Copiado.'); } catch (_) { dialog('Copiar', `<textarea rows="14" style="width:100%;font-family:monospace;font-size:12px">${esc(text)}</textarea>`); } }

/* ---------- ações ---------- */
function enrollBtn(id, n) {
  return n ? `<button class="btn sm" data-a="enroll" data-id="${esc(id)}" title="Alterar provas">Inscrito (${n})</button>` : `<button class="btn sm pri" data-a="enroll" data-id="${esc(id)}">Inscrever</button>`;
}
function openEntrySkipper(eid, boatId) {
  const ev = S.events[eid], b = S.boats[boatId], cur = skipperIn(boatId, eid), own = cur !== b.skipperId;
  dialog('Skipper · ' + b.name, `<div class="small muted">Prova: <b>${esc(ev.name)}</b>. Skipper habitual do barco: <b>${esc(skipperName(b.skipperId) || '—')}</b>.</div>
    <div class="grid-f">${field('esName', 'Skipper nesta prova', skipperName(cur), 'list="skList2" autocomplete="off"')}<datalist id="skList2">${Object.values(S.skippers).sort((x, y) => x.name.localeCompare(y.name)).map(x => `<option value="${esc(x.name)}">`).join('')}</datalist></div>
    <div class="small muted" id="esHint"></div>
    <div class="grid-f" id="esNew" hidden>${field('esLic', 'Nº licença do novo skipper (opcional)', '')}${sel('esClub', 'Clube do novo skipper', b.clubId, clubOpts())}</div>
    <label class="row small"><input type="checkbox" id="esAll"> Mudar também o skipper habitual do barco (todos os eventos)</label>
    <div class="row spread">${own ? `<button class="btn" data-a="entSkipReset" data-e="${esc(eid)}" data-id="${esc(boatId)}">Repor o habitual</button>` : '<span></span>'}<button class="btn pri" data-a="entSkipSave" data-e="${esc(eid)}" data-id="${esc(boatId)}">Gravar</button></div>`);
  const hint = () => { const nm = v('esName'), sid = findSkipper(nm); $('#esNew').hidden = !nm || !!sid; $('#esHint').textContent = !nm ? '' : sid ? 'Skipper existente.' : 'Skipper novo: será criado ao gravar.'; };
  $('#esName').oninput = hint; hint();
}
async function setEventSkipper(eid, boatId, skipperId) {
  const ev = clone(S.events[eid]); ev.skippers = Object.assign({}, ev.skippers || {});
  if (!skipperId || skipperId === S.boats[boatId].skipperId) delete ev.skippers[boatId]; else ev.skippers[boatId] = skipperId;
  if (!Object.keys(ev.skippers).length) delete ev.skippers;
  return save('events', eid, ev);
}
function openEnroll(boatId) {
  const cid = ctxId(), evs = champEvents(cid);
  const raced = eid => eventRaces(eid).some(r => (r.finishes || []).some(f => f.boatId === boatId));
  dialog('Inscrever · ' + S.boats[boatId].name, `<div class="small muted">Provas de ${esc(S.champs[cid].name)} em que o barco fica inscrito:</div>
    <div class="list">${evs.map(([eid, e]) => `<label class="item" style="cursor:pointer"><input type="checkbox" class="enrChk" value="${esc(eid)}" ${(e.entries || []).includes(boatId) ? 'checked' : ''} ${e.locked ? 'disabled title="Prova fechada"' : raced(eid) ? 'disabled title="Tem resultados nesta prova"' : ''}><div class="grow"><div class="title">${esc(e.name)}</div><div class="meta">${evDates(e)} · ${(e.entries || []).length} inscritos${e.locked ? ' · 🔒 fechada' : raced(eid) ? ' · com resultados' : ''}</div></div></label>`).join('')}</div>
    <div class="row spread"><button class="btn" data-a="finCancel">Cancelar</button><button class="btn pri" data-a="enrollSave" data-id="${esc(boatId)}">Gravar</button></div>`);
}
async function setEntry(eid, boatId, on) {
  const ev = clone(S.events[eid]), has = (ev.entries || []).includes(boatId);
  if (on === has) return true;
  if (ev.locked) { lockedMsg(); return false; }
  ev.entries = on ? [...(ev.entries || []), boatId].sort() : ev.entries.filter(b => b !== boatId);
  return save('events', eid, ev);
}
async function onClick(e) {
  const t = e.target.closest('[data-a]'); if (!t) return;
  if (t.closest('a[href]')) e.preventDefault();
  const a = t.dataset.a, id = t.dataset.id;
  const confirmOnce = (label) => { if (t.dataset.confirm === '1') return true; t.dataset.confirm = '1'; t.textContent = label || 'Confirmar: apagar de vez'; return false; };
  const evOf = () => { const r = S.races[id] || S.races[S.edit && S.edit.id]; return t.dataset.e || (['editEvent', 'eventSave', 'eventDel', 'entries', 'entriesSave'].includes(a) ? (id || (S.edit && S.edit.id)) : r ? r.event : ''); };
  if (['newRace', 'editRace', 'raceSave', 'raceDel', 'editFin', 'finSave', 'readSheet', 'editEvent', 'eventSave', 'eventDel', 'entries', 'entriesSave', 'entryDel', 'entryDelAll', 'entSkip', 'entSkipSave', 'entSkipReset'].includes(a) && isLocked(evOf())) { lockedMsg(); return; }
  if (a === 'evLock') {
    if (!confirmOnce('Confirmar: fechar prova')) return;
    const ev = clone(S.events[id]), day = ev.dateFrom, frozen = {};
    for (const b of ev.entries || []) {
      const boat = S.boats[b]; if (!boat) continue;
      const set = new Set();
      for (const f of Object.keys(E.SYSTEMS).concat('CDL')) { const c = E.certAt(boat, day, dbState(), f); if (c) set.add(c); }
      if (set.size) frozen[b] = [...set].map(clone);
    }
    ev.locked = { at: new Date().toISOString() }; ev.frozen = frozen;
    if (await save('events', id, ev)) { toast('Prova fechada: certificados congelados e alterações bloqueadas.'); render(); }
    return;
  }
  if (a === 'evUnlock') {
    if (t.dataset.confirm === '1') { t.dataset.confirm = '2'; t.textContent = 'Tem a certeza? Os resultados publicados podem mudar — clique para reabrir'; return; }
    if (t.dataset.confirm !== '2') { t.dataset.confirm = '1'; t.textContent = 'Reabrir uma prova publicada?'; return; }
    const ev = clone(S.events[id]); delete ev.locked; delete ev.frozen;
    if (await save('events', id, ev)) { toast('Prova reaberta. Volte a fechá-la depois de publicar.'); render(); }
    return;
  }
  if (a === 'grp') { S.group = t.dataset.k; render(); }
  else if (a === 'rgrp') { S.raceGroup = t.dataset.k; render(); }
  else if (a === 'rtab') { S.raceTab = t.dataset.k; render(); }
  else if (a === 'egrp') { S.evGroup = t.dataset.k; render(); }
  else if (a === 'fleetTab') { S.fleetTab = t.dataset.k; render(); }
  else if (a === 'fleetGo') { S.fleetTab = 'champ'; location.hash = 'frota'; render(); }
  else if (a === 'noCertFilter') { S.fleetNoCert = !S.fleetNoCert; render(); }
  else if (a === 'certQueue') { const ids = (t.dataset.ids || '').split(',').filter(Boolean); if (!ids.length) return; S.certQueue = { ids, i: 0 }; openCertForm(ids[0], 'orc'); }
  else if (a === 'certSkip') { if (!certQueueNext(S.certQueue && S.certQueue.ids[S.certQueue.i])) closeDlg(); }
  else if (a === 'certStop') { S.certQueue = null; closeDlg(); }
  else if (a === 'fleetEv') { S.fleetEv = t.dataset.k; render(); }
  else if (a === 'newChamp') openChampForm(null);
  else if (a === 'editChamp') openChampForm(id);
  else if (a === 'newEvent') openEventForm(null, t.dataset.c || null);
  else if (a === 'editEvent') openEventForm(id);
  else if (a === 'entries') { const eid = id || await ensureEvent(t.dataset.c); if (eid) openEntriesForm(eid); }
  else if (a === 'newRace') { const eid = t.dataset.e || await ensureEvent(t.dataset.c); if (eid) openRaceForm(null, eid); }
  else if (a === 'editRace') openRaceForm(id);
  else if (a === 'newBoat') openBoatForm(null, t.dataset.e || (t.dataset.c ? await ensureEvent(t.dataset.c) : '') || '');
  else if (a === 'editBoat') openBoatForm(id);
  else if (a === 'newSkipper') openSkipperForm(null);
  else if (a === 'editSkipper') openSkipperForm(id);
  else if (a === 'newClub') openClubForm(null);
  else if (a === 'editClub') openClubForm(id);
  else if (a === 'editFin') openFinishEditor(id);
  else if (a === 'addCert') openCertForm(id, 'orc');
  else if (a === 'certTab') openCertForm(t.dataset.b, t.dataset.k);
  else if (a === 'readSheet') readSheet(id);
  else if (a === 'finAdd') { S.edit.rows.push({ boatId: t.dataset.b || '', finish: '', code: 'FIN' }); drawFinishEditor(); }
  else if (a === 'finDel') { S.edit.rows.splice(+t.dataset.i, 1); drawFinishEditor(); }
  else if (a === 'finCancel') closeDlg();
  else if (a === 'finSave') {
    const rows = S.edit.rows.filter(r => r.boatId).map(r => { const o = { boatId: r.boatId }; if (r.code && r.code !== 'FIN') o.code = r.code; else o.finish = cleanTime(r.finish); if (r.code && r.code !== 'FIN' && r.finish) o.finish = cleanTime(r.finish); return o; });
    const ids = rows.map(r => r.boatId); if (new Set(ids).size !== ids.length) { toast('Há barcos repetidos.'); return; }
    const bad = rows.find(r => !r.code && E.secs(r.finish) == null); if (bad) { toast((bad.finish ? `Hora inválida (${bad.finish}) de ` : 'Falta a hora de ') + S.boats[bad.boatId].name + '. Use hhmmss, ex.: 164900.'); return; }
    const st = (S.edit.start || '').trim() ? cleanTime(S.edit.start.trim()) : '';
    if (st && E.secs(st) == null) { toast('Hora de largada inválida (hh:mm:ss).'); return; }
    const r = clone(S.races[S.edit.id]); r.finishes = rows; r.start = st;
    const isToD = String(r.system || '').startsWith('ToD'), dist = String(S.edit.dist || '').trim().replace(',', '.');
    if (isToD) { if (dist && !(Number(dist) > 0)) { toast('Distância inválida (milhas náuticas).'); return; } r.distance = dist ? Number(dist) : null; }
    const miss = [!st && 'a hora de largada', isToD && !r.distance && 'a distância'].filter(Boolean);
    if (await save('races', S.edit.id, r)) { toast(miss.length ? 'Chegadas gravadas · falta ' + miss.join(' e ') + ' para calcular.' : 'Chegadas gravadas.'); closeDlg(); }
  }
  else if (a === 'enroll') {
    const evs = champEvents(ctxId());
    if (evs.length <= 1 && !(evs.length && (evs[0][1].entries || []).includes(id))) {
      const eid = await ensureEvent(ctxId());
      if (eid && await setEntry(eid, id, true)) { toast(S.boats[id].name + ' inscrito em ' + S.champs[ctxId()].name + '.'); render(); }
      return;
    }
    openEnroll(id);
  }
  else if (a === 'unenroll') {
    const evs = champEvents(ctxId()).filter(([, e]) => (e.entries || []).includes(id));
    const raced = eid => eventRaces(eid).some(r => (r.finishes || []).some(f => f.boatId === id));
    if (evs.length !== 1) { openEnroll(id); return; }
    if (raced(evs[0][0])) { toast('Este barco tem resultados nesta prova: não pode ser retirado.'); return; }
    if (!confirmOnce('retirar?')) return;
    if (await setEntry(evs[0][0], id, false)) { toast(S.boats[id].name + ' retirado (continua na base de dados).'); render(); }
  }
  else if (a === 'enrollSave') {
    let ok = true;
    for (const el of document.querySelectorAll('.enrChk:not(:disabled)')) ok = (await setEntry(el.value, id, el.checked)) && ok;
    if (ok) { toast('Inscrições gravadas.'); closeDlg(); }
  }
  else if (a === 'entCopy') {
    const src = S.events[v('entCopy')]; if (!src) return;
    let n = 0; (src.entries || []).forEach(b => { if (S.boats[b] && !S.edit.set.has(b)) { S.edit.set.add(b); n++; } });
    S.edit.init = new Set(S.edit.set); toast(n + ' barco(s) adicionados.'); drawEntries();
  }
  else if (a === 'impConfirm') confirmImport();
  else if (a === 'entSkip') openEntrySkipper(t.dataset.e, id);
  else if (a === 'entSkipReset') { if (await setEventSkipper(t.dataset.e, id, '')) { toast('Skipper habitual reposto nesta prova.'); closeDlg(); } }
  else if (a === 'entSkipSave') {
    const nm = v('esName'), eid = t.dataset.e; let sid = findSkipper(nm) || '';
    if (nm && !sid) { sid = uniqueId('skippers', slug(nm)); if (!await save('skippers', sid, { name: nm, license: v('esLic'), clubId: v('esClub') })) return; }
    if ($('#esAll') && $('#esAll').checked) {
      const b = clone(S.boats[id]); b.skipperId = sid; if (!await save('boats', id, b)) return;
      if (!await setEventSkipper(eid, id, '')) return; toast('Skipper habitual do barco alterado.');
    } else { if (!await setEventSkipper(eid, id, sid)) return; toast(sid && sid !== S.boats[id].skipperId ? 'Skipper alterado só nesta prova.' : 'Skipper nesta prova = habitual.'); }
    closeDlg();
  }
  else if (a === 'entryDel') {
    if (!confirmOnce('retirar?')) return;
    if (await setEntry(t.dataset.e, id, false)) { toast(S.boats[id].name + ' retirado da prova (continua na base de dados).'); render(); }
  }
  else if (a === 'entryDelAll') {
    const eid = t.dataset.e, raced = new Set(eventRaces(eid).flatMap(r => (r.finishes || []).map(f => f.boatId)));
    const keep = (S.events[eid].entries || []).filter(b => raced.has(b));
    if (!confirmOnce(`Confirmar: retirar ${(S.events[eid].entries || []).length - keep.length}`)) return;
    const ev = clone(S.events[eid]); ev.entries = keep;
    if (await save('events', eid, ev)) { toast(keep.length ? `Inscrições retiradas; ${keep.length} com resultados mantidos.` : 'Todas as inscrições retiradas.'); render(); }
  }
  else if (a === 'entriesSave') {
    const ev = clone(S.events[S.edit.id]); ev.entries = [...S.edit.set].filter(b => S.boats[b]).sort();
    if (await save('events', S.edit.id, ev)) { toast('Inscrições gravadas.'); closeDlg(); }
  }
  else if (a === 'champSave') {
    const c = Object.assign(id ? clone(S.champs[id]) : {}, { name: v('cName'), season: v('cSeason'), clubId: v('cClub'), dateFrom: v('cFrom'), dateTo: v('cTo') || v('cFrom') }, readRules());
    if (!c.name) { toast('O campeonato precisa de nome.'); return; }
    if (!c.dateFrom) { toast('Indique a data de início do campeonato.'); return; }
    if (c.dateTo < c.dateFrom) { toast('A data de fim é anterior à de início.'); return; }
    const cid = id || uniqueId('champs', slug(c.name + ' ' + c.season));
    if (!await save('champs', cid, c)) return;
    S.ctx = 'c:' + cid; try { localStorage.setItem('ctx', S.ctx); } catch (_) {}
    closeDlg(); pickCtx(); if (id) render(); else location.hash = 'regatas';
  }
  else if (a === 'champDel') {
    if (champEvents(id).length) { toast('O campeonato tem provas: mova-as ou apague-as primeiro.'); return; }
    if (!confirmOnce()) return;
    if (await del('champs', id)) { S.ctx = null; closeDlg(); pickCtx(); render(); }
  }
  else if (a === 'eventSave') {
    if (!v('eName') || !v('eFrom')) { toast('Preencha o nome e a data de início.'); return; }
    const ev = Object.assign(id ? clone(S.events[id]) : { entries: [] }, { name: v('eName'), champ: v('eChamp'), dateFrom: v('eFrom'), dateTo: v('eTo') || v('eFrom'), clubId: v('eClub'), venue: v('eVenue') });
    if (ev.dateTo < ev.dateFrom) { toast('A data de fim é anterior à de início.'); return; }
    if (!ev.champ || !S.champs[ev.champ]) { toast('Escolha o campeonato.'); return; }
    ['discards', 'divLimits', 'groups', 'classGroups', 'abcGroup', 'minBoats'].forEach(k => delete ev[k]);
    const eid = id || uniqueId('events', slug(ev.name + ' ' + ev.dateFrom.slice(0, 4)));
    if (await save('events', eid, ev)) { S.ctx = 'c:' + ev.champ; try { localStorage.setItem('ctx', S.ctx); } catch (_) {} closeDlg(); pickCtx(); location.hash = 'prova-' + eid; }
  }
  else if (a === 'eventDel') {
    if (eventRaces(id).length) { toast('A prova tem regatas: apague-as primeiro.'); return; }
    if (!confirmOnce()) return;
    if (await del('events', id)) { closeDlg(); pickCtx(); location.hash = 'regatas'; }
  }
  else if (a === 'raceSave') {
    if (!v('rDate') || !v('rEvent')) { toast('Preencha a prova e a data.'); return; }
    if (v('rStart') && E.secs(v('rStart')) == null) { toast('Hora de largada inválida (hh:mm:ss).'); return; }
    if (v('rLim') && E.secs(v('rLim')) == null) { toast('Tempo limite inválido (h:mm).'); return; }
    if (v('rDist') && !(Number(v('rDist').replace(',', '.')) > 0)) { toast('Distância inválida (milhas náuticas).'); return; }
    const base = id ? clone(S.races[id]) : { finishes: [] };
    Object.assign(base, { name: v('rName'), event: v('rEvent'), date: v('rDate'), start: v('rStart') ? cleanTime(v('rStart')) : '', system: v('rSys'), distance: v('rDist') ? Number(v('rDist').replace(',', '.')) : null, status: v('rStatus') });
    const lim = v('rLim') ? cleanTime(v('rLim')) : '';
    if (v('rLimMode') === 'dur') { base.timeLimitDur = lim; base.timeLimit = ''; } else { base.timeLimit = lim; base.timeLimitDur = ''; }
    const rid = id || uniqueId('races', slug(v('rEvent') + '-' + (v('rName') || 'regata')));
    if (await save('races', rid, base)) {
      const ev = S.events[base.event];
      if (ev && (base.date < ev.dateFrom || base.date > ev.dateTo)) { const e2 = clone(ev); if (base.date < e2.dateFrom) e2.dateFrom = base.date; if (base.date > e2.dateTo) e2.dateTo = base.date; await save('events', base.event, e2); }
      closeDlg(); location.hash = 'race-' + rid;
    }
  }
  else if (a === 'raceDel') { if (!confirmOnce()) return; const eid = S.races[id].event, multi = champEvents((S.events[eid] || {}).champ).length > 1; if (await del('races', id)) { closeDlg(); location.hash = multi ? 'prova-' + eid : 'regatas'; } }
  else if (a === 'boatSave') {
    if (!v('bName')) { toast('O barco precisa de nome.'); return; }
    const skName = v('bSkipName');
    let skipperId = findSkipper(skName) || '';
    if (skName && !skipperId) {
      skipperId = uniqueId('skippers', slug(skName));
      if (!await save('skippers', skipperId, { name: skName, license: v('skLic'), clubId: v('skClub') || v('bClub') })) return;
    }
    const pick = (document.querySelector('input[name=certPick]:checked') || {}).value || 'none';
    const b = id ? clone(S.boats[id]) : { certs: [] };
    const newDiv = v('bDiv'), oldDiv = b.div || '';
    // mudança de divisão num barco já existente: guarda o histórico para não alterar campeonatos anteriores
    if (id && newDiv !== oldDiv) b.divHist = (b.divHist && b.divHist.length ? b.divHist : [{ from: '0000-01-01', div: oldDiv }]).concat([{ from: today(), div: newDiv }]);
    Object.assign(b, { sponsor: v('bSponsor').replace(/\s+/g, ' '), name: boatCase(v('bName')), sail: v('bSail'), type: modelCase(v('bType')), clubId: v('bClub'), skipperId, aka: v('bAka') ? v('bAka').split(',').map(s => s.trim().toUpperCase()).filter(Boolean) : [], div: v('bDiv'), note: $('#bNote').value.trim() });
    if (v('bCls')) b.classRef = v('bCls'); else delete b.classRef;
    if (pick !== 'none' && !b.classRef) {
      const [kind, ref] = [pick.slice(0, pick.indexOf(':')), pick.slice(pick.indexOf(':') + 1)];
      const r = S.catalog && S.catalog.rows.find(x => x[10] === ref);
      if (r) b.certs = (b.certs || []).concat([catCert(r, kind)]);
    }
    const bid = id || slug(v('bName'));
    if (!id && S.boats[bid]) { toast('Já existe um barco com esse nome.'); return; }
    if (!await save('boats', bid, b)) return;
    const enter = t.dataset.e;
    if (!id && enter && S.events[enter]) { const ev = clone(S.events[enter]); ev.entries = [...new Set((ev.entries || []).concat([bid]))].sort(); await save('events', enter, ev); toast('Barco criado e inscrito.'); closeDlg(); S.fleetTab = 'champ'; location.hash = 'frota'; render(); return; }
    closeDlg(); location.hash = 'boat-' + bid;
  }
  else if (a === 'boatDel') {
    if (Object.values(S.races).some(r => (r.finishes || []).some(f => f.boatId === id))) { toast('Este barco tem regatas: não pode ser apagado.'); return; }
    if (Object.values(S.events).some(e => (e.entries || []).includes(id))) { toast('Este barco está inscrito em provas: retire as inscrições primeiro.'); return; }
    if (!confirmOnce()) return;
    if (await del('boats', id)) { closeDlg(); location.hash = 'frota'; }
  }
  else if (a === 'skipperSave') {
    if (!v('sName')) { toast('O skipper precisa de nome.'); return; }
    const s = Object.assign(id ? clone(S.skippers[id]) : {}, { name: v('sName'), clubId: v('sClub'), license: v('sLic') });
    if (await save('skippers', id || uniqueId('skippers', slug(s.name)), s)) closeDlg();
  }
  else if (a === 'skipperDel') {
    if (Object.values(S.boats).some(b => b.skipperId === id)) { toast('Este skipper está associado a barcos.'); return; }
    if (!confirmOnce()) return;
    if (await del('skippers', id)) closeDlg();
  }
  else if (a === 'clubSave') {
    if (!v('clName')) { toast('O clube precisa de nome.'); return; }
    const c = Object.assign(id ? clone(S.clubs[id]) : {}, { name: v('clName'), short: v('clShort') });
    if (S.edit && S.edit.kind === 'club') { if (S.edit.logo) c.logo = S.edit.logo; else delete c.logo; }
    if (await save('clubs', id || uniqueId('clubs', slug(c.short || c.name)), c)) { closeDlg(); pickCtx(); }
  }
  else if (a === 'clLogoDel') { S.edit.logo = ''; $('#clLogoPrev').innerHTML = '<span class="small muted">Sem logótipo (usa as iniciais)</span>'; t.hidden = true; }
  else if (a === 'clubDel') {
    const used = Object.values(S.boats).some(b => b.clubId === id) || Object.values(S.skippers).some(s => s.clubId === id) || Object.values(S.events).some(e => e.clubId === id) || Object.values(S.champs).some(c => c.clubId === id);
    if (used) { toast('Este clube está em uso.'); return; }
    if (!confirmOnce()) return;
    if (await del('clubs', id)) closeDlg();
  }
  else if (a === 'certDel') {
    if (!confirmOnce('apagar?')) return;
    const b = clone(S.boats[t.dataset.b]); b.certs.splice(+t.dataset.i, 1); await save('boats', t.dataset.b, b);
  }
  else if (a === 'certOk') {
    const b = clone(S.boats[t.dataset.b]), c = E.certAt(b, t.dataset.d, dbState()); if (!c) return;
    const i = (b.certs || []).findIndex(x => JSON.stringify(x) === JSON.stringify(c)); if (i < 0) return;
    b.certs[i].verified = today();
    if (await save('boats', t.dataset.b, b)) { toast('Certificado marcado como verificado.'); render(); }
  }
  else if (a === 'catUse') {
    const r = S.catalog.rows.find(x => x[10] === t.dataset.ref); if (!r) return;
    // barco que já tem certificado: o novo vale a partir do dia seguinte à emissão (não altera provas já corridas)
    const hasCert = (S.boats[t.dataset.b].certs || []).length, next = d => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10); };
    addCert(t.dataset.b, catCert(r, t.dataset.k, v('cFrom') || (hasCert ? next(String(r[5])) : '')));
  }
  else if (a === 'certManual') {
    const n = x => x ? Number(x.replace(',', '.')) : null;
    let CL = n(v('mCL')), WL = n(v('mWL')); const tCL = n(v('mTodCL')), tWL = n(v('mTodWL')), gph = n(v('mGPH'));
    const yr = Number(v('mYear')) || 0; let conv = false;
    if (yr && (yr < 1990 || yr > 2100)) { toast('Ano do certificado inválido.'); return; }
    if (!CL && tCL) CL = Math.round(600 / tCL * 1e4) / 1e4;
    if (tWL) WL = Math.round(600 / tWL * 1e4) / 1e4;
    else if (WL && yr && yr <= 2018) { WL = Math.round(WL * 600 / 675 * 1e4) / 1e4; conv = true; } // regra ORC: ToT barl./sotav. passou de 675÷ToD para 600÷ToD em 2019
    if (!CL && !WL && !gph) { toast('Indique pelo menos um ToT, ToD ou GPH.'); return; }
    const c = { from: v('mFrom'), kind: v('mKind'), src: (v('mSrc') || v('mKind')) + (yr ? ' · cert. ' + yr : '') + (conv ? ' · ToT barl. convertido 675→600' : '') };
    if (yr) c.year = yr; if (CL) c.ToT_CL = CL; if (WL) c.ToT_WL = WL; if (tCL) c.ToD_CL = tCL; if (tWL) c.ToD_WL = tWL; if (gph) c.GPH = gph; if (n(v('mCDL'))) c.CDL = n(v('mCDL'));
    addCert(t.dataset.b, c);
  }
  else if (a === 'certDeriv') {
    const ref = S.boats[v('dRef')], target = Number(v('dTarget').replace(',', '.')), from = v('dFrom');
    const rc = ref && E.certAt(ref, from, dbState(), 'ToT_CL');
    if (!rc || !target) { toast('Escolha a referência e o ToT pretendido.'); return; }
    const f = target / rc.ToT_CL, r4 = x => Math.round(x * 1e4) / 1e4;
    const c = { from, kind: 'derivado', ToT_CL: target, src: `derivado de ${ref.name} (${rc.src || ''}) × ${f.toFixed(5)}` };
    if (rc.ToT_WL) c.ToT_WL = r4(rc.ToT_WL * f);
    if (rc.GPH) c.GPH = Math.round(rc.GPH / f * 10) / 10;
    addCert(t.dataset.b, c);
  }
  else if (a === 'siteLink') {
    const url = SITE_URL + '?c=' + encodeURIComponent(id) + '#classificacao', c = S.champs[id] || {};
    dialog('Site público', `<div class="small muted">Link do site público, já aberto em <b>${esc(c.name || '')}</b>. Mostra o que foi publicado (diga "publica" depois de alterar resultados).</div>
      <input id="siteUrl" readonly value="${esc(url)}" style="padding:9px;border:1px solid var(--line);border-radius:8px;background:var(--bg);width:100%;font-size:.85rem">
      <div class="row"><a class="btn pri" href="${esc(url)}" target="_blank" rel="noopener" style="text-decoration:none">Abrir site</a><button class="btn" data-a="siteCopy">Copiar link</button>${navigator.share ? '<button class="btn" data-a="siteShare">Partilhar…</button>' : ''}</div>`);
  }
  else if (a === 'siteCopy') copy(v('siteUrl'));
  else if (a === 'siteShare') { try { await navigator.share({ title: 'Resultados · ' + ((S.champs[ctxId()] || {}).name || 'ORC Scoring'), url: v('siteUrl') }); } catch (_) {} }
  else if (a === 'entryList') openEntryList(t.dataset.e ? 'event' : 'champ', t.dataset.e || t.dataset.c);
  else if (a === 'elAll') document.querySelectorAll('.elG').forEach(x => { x.checked = t.dataset.v === '1' || x.value === 'GERAL'; });
  else if (a === 'elTxt' || a === 'elHtml' || a === 'elXlsx') {
    if (!document.querySelector('.elG:checked')) { toast('Escolha pelo menos uma lista.'); return; }
    if (a === 'elTxt') { copy(entryText()); return; }
    const sc = entryScope(S.entExp.kind, S.entExp.id), base = slug(sc.title) + '-entry-list';
    if (a === 'elHtml') { if (await saveAs(base, entryHTML(), t.dataset.f)) closeDlg(); return; }
    try { const buf = await entryXLSX(); if (await saveFile(base + '.xlsx', new Uint8Array(buf), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')) closeDlg(); } catch (e) { toast('Não foi possível criar o Excel (' + (e.message || e) + ').'); }
  }
  else if (a === 'export') openExport(t.dataset.k || 'champ', id);
  else if (a === 'expAll') document.querySelectorAll('.expG').forEach(x => { x.checked = t.dataset.v === '1'; });
  else if (a === 'expTxt' || a === 'expHtml') {
    if (!document.querySelector('.expG:checked')) { toast('Escolha pelo menos uma classificação.'); return; }
    if (a === 'expTxt') { copy(exportText()); return; }
    const sc = expScope(S.exp.kind, S.exp.id), name = slug(sc.title + (sc.kind === 'race' && sc.sub ? '-' + sc.sub : ''));
    if (await saveAs(name, exportHTML(), t.dataset.f)) closeDlg();
  }
}
document.addEventListener('input', e => { if (e.target.id === 'fleetQ') { S.fleetQ = e.target.value; const pos = e.target.selectionStart; render(); const q = $('#fleetQ'); q.focus(); q.setSelectionRange(pos, pos); } });
/* ---------- importar inscritos ---------- */
function loadScript(src) { return new Promise((ok, ko) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => ko(new Error('não carregou ' + src)); document.head.appendChild(s); }); }
async function readSheetRows(file) {
  if (!window.XLSX) await loadScript('https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js');
  const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
  return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: false, defval: '' });
}
const COLMAP = [
  ['name', /^(barco|nome|nome do barco|embarcacao|yacht|boat|boat name|yacht name)$/],
  ['sail', /(vela|sail)/], ['type', /(modelo|tipo|type|model|design|classe)/],
  ['skipper', /(skipper|timoneiro|responsavel|owner|armador|helm)/], ['license', /(licen|license|licence)/], ['club', /(clube|club)/],
];
function parseEntries(rows) {
  const key = c => String(c || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z ]/g, '').trim();
  const hi = rows.findIndex(r => r.some(c => COLMAP[0][1].test(key(c))));
  if (hi < 0) throw new Error('não encontrei a coluna do nome do barco (ex.: "Barco")');
  const cols = {};
  rows[hi].forEach((c, i) => { const k = key(c); const m = COLMAP.find(([f, re]) => cols[f] == null && re.test(k)); if (m) cols[m[0]] = i; });
  return rows.slice(hi + 1).map(r => Object.fromEntries(COLMAP.map(([f]) => [f, cols[f] == null ? '' : String(r[cols[f]] || '').trim()]))).filter(x => x.name);
}
function findBoat(x) {
  const sl = norm(x.sail), n = norm(x.name);
  return (Object.entries(S.boats).find(([, b]) => sl.length >= 3 && norm(b.sail) === sl)
    || Object.entries(S.boats).find(([, b]) => norm(b.name) === n || (b.aka || []).some(a => norm(a) === n)) || [null])[0];
}
function findClub(name) { const n = norm(name); return n ? (Object.entries(S.clubs).find(([, c]) => norm(c.short) === n || norm(c.name) === n) || [null])[0] : null; }
/* PDF ou fotografia da lista de inscritos: páginas → imagens → leitura com o Claude */
const PDFJS = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/';
async function pdfToImages(file, maxPages) {
  if (!window.pdfjsLib) await loadScript(PDFJS + 'pdf.min.js');
  pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.js';
  const doc = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise, out = [];
  for (let i = 1; i <= Math.min(doc.numPages, maxPages || 6); i++) {
    const page = await doc.getPage(i), vp0 = page.getViewport({ scale: 1 }), vp = page.getViewport({ scale: Math.min(2.5, 1800 / vp0.width) });
    const cv = document.createElement('canvas'); cv.width = vp.width; cv.height = vp.height;
    await page.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise;
    out.push(await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.85)));
  }
  return out;
}
async function readEntriesWithClaude(file) {
  if (!SAMPLE) throw new Error('a leitura com o Claude não está disponível nesta vista');
  const isPdf = /pdf$/i.test(file.type) || /\.pdf$/i.test(file.name);
  const images = isPdf ? await pdfToImages(file, 6) : [await shrink(file)];
  if (!images.length) throw new Error('o PDF não tem páginas');
  const prompt = `És secretário de regata. Lê a lista de inscritos de uma regata de vela (imagens das páginas de um documento).
Devolve APENAS JSON: {"rows":[{"name":"nome do barco","sail":"número de vela ou ''","type":"modelo/tipo do barco ou ''","skipper":"nome do skipper/responsável ou ''","license":"nº de licença ou ''","club":"clube (nome ou sigla) ou ''"}],"notes":"observações curtas em português"}
Regras: uma linha por barco, pela ordem do documento; ignora cabeçalhos, totais, assinaturas e linhas vazias; não inventes dados — campo em falta fica ''; mantém os nomes como estão escritos.`;
  const res = await SAMPLE.json(prompt, { images, modelTier: 'complex' });
  const rows = ((res && res.rows) || []).map(x => ({ name: String(x.name || '').trim(), sail: String(x.sail || '').trim(), type: String(x.type || '').trim(), skipper: String(x.skipper || '').trim(), license: String(x.license || '').trim(), club: String(x.club || '').trim() })).filter(x => x.name);
  return { rows, notes: (res && res.notes) || '', pages: images.length };
}
async function importEntries(file, eid) {
  const viaClaude = /pdf$|^image\//i.test(file.type) || /\.(pdf|jpe?g|png|heic|webp)$/i.test(file.name);
  dialog('Importar inscritos', `<div class="info">${viaClaude ? 'A ler a lista com o Claude… pode demorar alguns segundos.' : 'A ler o ficheiro…'}</div>`);
  try {
    let parsed, readNote = '';
    if (viaClaude) { const [r] = await Promise.all([readEntriesWithClaude(file), loadCatalog()]); parsed = r.rows; readNote = `Lido com o Claude (${r.pages} página${r.pages > 1 ? 's' : ''}) — confirme nomes, velas e clubes antes de importar.${r.notes ? ' Notas: ' + r.notes : ''}`; }
    else { const [rows] = await Promise.all([readSheetRows(file), loadCatalog()]); parsed = parseEntries(rows); }
    const list = parsed.map(x => {
      const boatId = findBoat(x), m = boatId ? null : certMatches(x.name, x.sail, x.type);
      return Object.assign(x, { boatId, cert: m && m.own[0] ? m.own[0][10] : null, modelN: m ? m.model.length + m.weak.length : 0 });
    });
    if (!list.length) throw new Error('o ficheiro não tem linhas com nome de barco');
    S.edit = { kind: 'import', id: eid, list };
    const ev = S.events[eid];
    const row = (x, i) => `<tr><td><input type="checkbox" class="impChk" data-i="${i}" checked></td><td class="boat">${esc(x.name.toUpperCase())}<span class="sub">${esc([x.sail, x.type].filter(Boolean).join(' · '))}</span></td><td>${esc(x.skipper)}${x.skipper && !findSkipper(x.skipper) ? ' <span class="chip">novo</span>' : ''}</td><td>${esc(x.club)}${x.club && !findClub(x.club) ? ' <span class="chip">novo</span>' : ''}</td>
      <td>${x.boatId ? `<span class="chip k-orc">na BD</span>${(ev.entries || []).includes(x.boatId) ? ' <span class="chip">já inscrito</span>' : ''}` : '<span class="chip k-teste">novo</span>'}</td>
      <td>${x.boatId ? (E.certAt(S.boats[x.boatId], ev.dateFrom || today(), dbState()) ? 'tem' : '<span class="chip">sem</span>') : x.cert ? '<span class="chip k-orc">ORC encontrado</span>' : `<span class="chip">sem${x.modelN ? ' · ' + x.modelN + ' do modelo' : ''}</span>`}</td></tr>`;
    dialog('Importar inscritos · ' + ev.name, `${readNote ? `<div class="info small">${esc(readNote)}</div>` : ''}<div class="small muted">${list.length} linhas lidas. Barcos já na base de dados (mesma vela ou nome) são reaproveitados; os novos são criados com o certificado ORC próprio quando é encontrado. Para os "sem", escolha depois em Inscritos → "sem certificado".</div>
      <div class="scroll"><table><thead><tr><th></th><th>Barco</th><th>Skipper</th><th>Clube</th><th>Estado</th><th>Cert.</th></tr></thead><tbody>${list.map(row).join('')}</tbody></table></div>
      <div class="row spread"><button class="btn" data-a="finCancel">Cancelar</button><button class="btn pri" data-a="impConfirm">Importar e inscrever</button></div>`);
  } catch (err) { dialog('Importar inscritos', `<div class="warn">Não foi possível importar: ${esc(err.message || err)}.</div><div class="small muted">Use um ficheiro .xlsx ou .csv com uma linha de títulos (Barco, Vela, Modelo, Skipper, Licença, Clube), ou um PDF/foto legível da lista.</div>`); }
}
async function confirmImport() {
  if (S.importing) return;
  S.importing = true; const btn = $('[data-a=impConfirm]'); if (btn) { btn.disabled = true; btn.textContent = 'A importar…'; }
  try { await doImport(); } finally { S.importing = false; }
}
async function doImport() {
  const { id: eid, list } = S.edit;
  const chosen = [...document.querySelectorAll('.impChk:checked')].map(x => list[+x.dataset.i]);
  toast('A importar ' + chosen.length + ' barco(s)…');
  const ids = [];
  for (const x of chosen) {
    let clubId = findClub(x.club) || '';
    if (x.club && !clubId) { clubId = uniqueId('clubs', slug(x.club)); if (!await save('clubs', clubId, { name: x.club, short: x.club.length <= 12 ? x.club : '' })) return; }
    let skipperId = findSkipper(x.skipper) || '';
    if (x.skipper && !skipperId) { skipperId = uniqueId('skippers', slug(x.skipper)); if (!await save('skippers', skipperId, { name: x.skipper, license: x.license, clubId })) return; }
    else if (skipperId && x.license && !S.skippers[skipperId].license) await save('skippers', skipperId, Object.assign(clone(S.skippers[skipperId]), { license: x.license }));
    let bid = x.boatId;
    if (bid && skipperId && skipperId !== S.boats[bid].skipperId) { if (!await setEventSkipper(eid, bid, skipperId)) return; }
    if (!bid) {
      bid = uniqueId('boats', slug(x.name));
      const r = x.cert && S.catalog.rows.find(c => c[10] === x.cert);
      const b = { name: boatCase(x.name), sail: x.sail, type: modelCase(x.type), clubId, skipperId, aka: [], div: '', note: '', certs: r ? [catCert(r, 'orc')] : [] };
      if (!await save('boats', bid, b)) return;
    }
    ids.push(bid);
  }
  const ev = clone(S.events[eid]); ev.entries = [...new Set((ev.entries || []).concat(ids))].sort();
  if (await save('events', eid, ev)) {
    const day = ev.dateFrom || today(), nc = ids.filter(b => S.boats[b] && !S.boats[b].classRef && !E.certAt(S.boats[b], day, dbState())).length;
    toast(ids.length + ' barco(s) inscritos' + (nc ? ` · ⚠ ${nc} sem certificado — ver aviso na Frota.` : '.')); closeDlg(); S.fleetTab = 'champ'; location.hash = 'frota'; render();
  }
}
// Safari (Mac) deixa o calendário do campo de data aberto depois de escolher o dia: tirar o foco fecha-o.
document.addEventListener('change', e => { if (e.target && e.target.type === 'date') setTimeout(() => e.target.blur(), 0); }, true);
document.addEventListener('change', e => { const el = e.target; if (el && (el.id === 'rStart' || el.id === 'rLim') && el.value && E.secs(el.value) != null) el.value = cleanTime(el.value); }, true);
document.addEventListener('change', async e => {
  if (e.target.id === 'clLogo' && e.target.files[0]) {
    try { const url = await logoDataUrl(e.target.files[0]); if (url.length > 60000) { toast('Imagem demasiado pesada mesmo reduzida; experimente um PNG mais simples.'); return; }
      S.edit.logo = url; $('#clLogoPrev').innerHTML = `<img class="clogo big" src="${url}" alt="">`; const d = $('[data-a=clLogoDel]'); if (d) d.hidden = false; }
    catch (_) { toast('Não foi possível ler a imagem.'); }
    e.target.value = ''; return;
  }
  if (e.target.id === 'impFile' && e.target.files[0]) { const f = e.target.files[0], d = e.target.dataset; e.target.value = ''; const eid = d.e || await ensureEvent(d.c); if (eid && isLocked(eid)) { lockedMsg(); return; } return eid && importEntries(f, eid); }
  if (e.target.id !== 'photoIn' || !e.target.files[0]) return;
  if (!ASSETS) { toast('Só os editores podem guardar fotografias.'); return; }
  const id = e.target.dataset.id; if (isLocked((S.races[id] || {}).event)) { e.target.value = ''; lockedMsg(); return; } toast('A enviar fotografia…');
  try {
    const up = await ASSETS.upload(await shrink(e.target.files[0]));
    const r = clone(S.races[id]); r.photos = (r.photos || []).concat([up.id]);
    if (await save('races', id, r)) toast('Fotografia guardada.');
  } catch (err) { toast('Não foi possível guardar a foto (' + (err.code || err.message) + ').'); }
});
$('#dlg') && $('#dlg').addEventListener('close', () => { if (S.certQueue && !$('#dlg').open) setTimeout(() => { if (!$('#dlg').open) S.certQueue = null; }, 0); if (S.edit) { S.edit = null; render(); } });
init();
