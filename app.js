(() => {
'use strict';
const SPEICHER = 'filmarchiv-v1', KEY_SPEICHER = 'filmarchiv-tmdb-key';
const DIENSTE = ['Netflix','Amazon Prime Video','Disney+','Apple TV+','Paramount+','WOW / Sky','RTL+','Joyn','MagentaTV','ARD / ZDF Mediathek','Crunchyroll','Kino','Fernsehen','DVD / Blu-ray','Sonstiges'];
const IMG = 'https://image.tmdb.org/t/p/';
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const norm = s => String(s ?? '').toLocaleLowerCase('de').normalize('NFKD').replace(/[̀-ͯ]/g,'').replace(/ß/g,'ss').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const heute = () => { const d = new Date(); d.setMinutes(d.getMinutes()-d.getTimezoneOffset()); return d.toISOString().slice(0,10); };
const datumDE = iso => { if(!iso) return ''; const [y,m,d] = iso.split('-'); return `${d}.${m}.${y}`; };
const jahr = s => (String(s||'').match(/\d{4}/)||[''])[0];

const lade = (k, std) => { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? std; } catch(e){ return std; } };
const ablegen = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch(e){ return false; } };

/* ---------- Familienprofile: jedes Profil hat eigene Speicher-Schlüssel ---------- */
let profile = lade('filmarchiv-profile', null);
if(!profile || !Array.isArray(profile.liste) || !profile.liste.length) profile = {liste:[{id:'haupt', name:'Mein Profil', symbol:'🎬', t:0}], weg:{}};
if(!profile.weg) profile.weg = {};
let profilId = lade('filmarchiv-profil-aktiv', 'haupt');
if(!profile.liste.some(p=>p.id===profilId)) profilId = 'haupt';
const PK = (k, pid=profilId) => pid==='haupt' ? k : k + '@' + pid;

let tmdbKey = ''; try { tmdbKey = localStorage.getItem(KEY_SPEICHER) || ''; } catch(e) {}
let liste = lade(PK(SPEICHER), []); if(!Array.isArray(liste)) liste = [];
// Gelöschte Einträge merken (für den Abgleich zwischen Geräten)
let geloescht = lade(PK('filmarchiv-geloescht'), {});
const einstPruefen = x => { x = x || {}; if(!Array.isArray(x.listen)) x.listen = []; if(!Array.isArray(x.abos)) x.abos = []; if(!x.listenWeg) x.listenWeg = {}; x.geaendert = x.geaendert || 0; return x; };
let einstellungen = einstPruefen(lade(PK('filmarchiv-einst'), null));
function einstSichern(){ einstellungen.geaendert = Date.now(); ablegen(PK('filmarchiv-einst'), einstellungen); syncBald(); }
function sichern(ohneSync){
  const ok = ablegen(PK(SPEICHER), liste) && ablegen(PK('filmarchiv-geloescht'), geloescht);
  if(!ok) toast('Speicher voll – bitte Sicherung herunterladen');
  if(!ohneSync) syncBald();
  return ok;
}
let syncBald = () => {}; // wird vom Sync-Teil ersetzt

function toast(t){ const el=$('toast'); el.textContent=t; el.classList.add('an'); clearTimeout(toast.z); toast.z=setTimeout(()=>el.classList.remove('an'),2200); }

/* ---------- Datenquellen ---------- */
async function holen(url, opt={}){
  for(let versuch = 0; ; versuch++){
    const ctrl = new AbortController(); const z = setTimeout(()=>ctrl.abort(), 12000);
    try { const r = await fetch(url, {...opt, signal: ctrl.signal});
      if(r.status === 429 && versuch < 3){ await new Promise(k=>setTimeout(k, 1000*Math.min(10, +r.headers.get('Retry-After') || 2*(versuch+1)))); continue; }
      if(!r.ok) throw new Error('HTTP '+r.status); return await r.json(); }
    finally { clearTimeout(z); }
  }
}
function tmdb(pfad, params={}){
  const u = new URL('https://api.themoviedb.org/3' + pfad);
  u.searchParams.set('language','de-DE');
  for(const [k,v] of Object.entries(params)) u.searchParams.set(k,v);
  const opt = {};
  if(tmdbKey.startsWith('eyJ')) opt.headers = {Authorization:'Bearer '+tmdbKey, accept:'application/json'};
  else u.searchParams.set('api_key', tmdbKey);
  return holen(u.toString(), opt);
}
const cine = (pfad) => holen('https://v3-cinemeta.strem.io' + pfad);

// Einheitliches Format für Treffer
function ausTmdb(r){
  const typ = r.media_type || (r.first_air_date !== undefined ? 'tv' : 'movie');
  return { key:`tmdb:${typ}:${r.id}`, quelle:'tmdb', id:r.id, typ: typ==='tv'?'serie':'film', titel: r.title || r.name || '', jahr: jahr(r.release_date || r.first_air_date), poster: r.poster_path ? IMG+'w342'+r.poster_path : '' };
}
function ausCine(m, typ){
  return { key:`imdb:${m.id}`, quelle:'cine', id:m.id, imdb:m.id, typ: (m.type||typ)==='series'?'serie':'film', titel:m.name||'', jahr: jahr(m.releaseInfo || m.year), poster: m.poster || '' };
}

async function suchen(text, seite=1){
  if(tmdbKey){
    const [m, p] = await Promise.all([tmdb('/search/multi', {query:text, include_adult:'false', page:String(seite)}), seite>1 ? {results:[]} : tmdb('/search/person', {query:text, include_adult:'false'}).catch(()=>({results:[]}))]);
    const titel = (m.results||[]).filter(r=>r.media_type==='movie'||r.media_type==='tv').map(ausTmdb);
    const personen = (p.results||[]).filter(x=>x.profile_path || (x.known_for||[]).length).slice(0,12).map(x=>({id:x.id, name:x.name, bild:x.profile_path?IMG+'w185'+x.profile_path:'', fach:x.known_for_department, bekannt:(x.known_for||[]).map(k=>k.title||k.name).filter(Boolean).slice(0,2).join(', ')}));
    return {titel, personen, mehr: seite < (m.total_pages||1)};
  }
  const q = encodeURIComponent(text);
  const [f,s] = await Promise.allSettled([cine(`/catalog/movie/top/search=${q}.json`), cine(`/catalog/series/top/search=${q}.json`)]);
  const filme = f.status==='fulfilled' ? (f.value.metas||[]).map(m=>ausCine(m,'movie')) : [];
  const serien = s.status==='fulfilled' ? (s.value.metas||[]).map(m=>ausCine(m,'series')) : [];
  if(f.status==='rejected' && s.status==='rejected') throw new Error('offline');
  // abwechselnd mischen, damit Filme und Serien oben stehen
  const out=[]; for(let i=0;i<Math.max(filme.length,serien.length);i++){ if(filme[i])out.push(filme[i]); if(serien[i])out.push(serien[i]); }
  return {titel: out.filter(x=>/^tt\d+$/.test(x.id)), personen: []};
}

const FACH = {Acting:'Schauspiel', Directing:'Regie', Writing:'Drehbuch', Production:'Produktion', Sound:'Musik', Camera:'Kamera', Editing:'Schnitt'};
function personKachel(p){
  return `<button class="person" type="button" data-p='${esc(JSON.stringify({id:p.id,name:p.name,bild:p.bild||''}))}'><div class="bild">${p.bild?`<img src="${esc(p.bild)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()" style="width:100%;height:100%;object-fit:cover;border-radius:50%">`:'👤'}</div><b>${esc(p.name)}</b><span>${esc(p.rolle || p.bekannt || FACH[p.fach] || '')}</span></button>`;
}

async function personDaten(p){
  const d = await tmdb(`/person/${p.id}`, {append_to_response:'combined_credits'});
  let bio = d.biography || '', bioEnglisch = false;
  if(!bio){ try { const e = await tmdb(`/person/${p.id}`, {language:'en-US'}); bio = e.biography||''; bioEnglisch = !!bio; } catch(e){} }
  const roh = [...(d.combined_credits?.cast||[]), ...(d.combined_credits?.crew||[]).filter(c=>c.job==='Director')];
  const gesehen = new Map();
  for(const r of roh){
    if(r.media_type!=='movie' && r.media_type!=='tv') continue;
    if(r.media_type==='tv' && (r.genre_ids||[]).some(g=>g===10767||g===10763||g===10764)) continue; // Talkshow, Nachrichten, Reality
    const k = r.media_type+r.id; const alt = gesehen.get(k);
    const rolle = r.job==='Director' ? 'Regie' : (r.character||'');
    if(alt){ if(rolle && !alt.rolle.includes(rolle)) alt.rolle += (alt.rolle?' · ':'')+rolle; continue; }
    gesehen.set(k, {...ausTmdb({...r, media_type:r.media_type}), rolle, pop:r.popularity||0, folgen:r.episode_count||0});
  }
  // Talkshow-Gastauftritte (Serie mit 1–2 Folgen, ohne Rolle) aussortieren
  const werke = [...gesehen.values()].filter(w => !(w.typ==='serie' && w.folgen<=2 && !w.rolle));
  return { art:'person', id:p.id, name:d.name||p.name, bild: d.profile_path?IMG+'w342'+d.profile_path:(p.bild||''), fach:d.known_for_department,
    geburt:d.birthday, tod:d.deathday, ort:d.place_of_birth, bio, bioEnglisch, werke };
}

let entSeite = 1, entTyp = 'movie', entDienst = (()=>{ try { const v = JSON.parse(localStorage.getItem(PK('filmarchiv-ent-dienst'))); if(v!==null) return v; } catch(e){} try { return (JSON.parse(localStorage.getItem(PK('filmarchiv-einst')))?.abos||[]).length ? 'abos' : ''; } catch(e){ return ''; } })(), entGenre = '', entZeit = '', entSort = 'beliebt', entDienste = null, entGenres = {}, entNr = 0;
const ZEITEN = [['','Alle'],['2020-','ab 2020'],['2010-2019','2010er'],['2000-2009','2000er'],['1990-1999','90er'],['1980-1989','80er'],['-1979','älter']];
let entLaedt = false;
async function entdecken(neu){
  if(!tmdbKey){ $('ent-hinweis').innerHTML = `<div class="hinweisbox"><b>Entdecken braucht den kostenlosen TMDB-Schlüssel.</b> Damit kannst du z. B. „Komödien auf Netflix aus den 90ern“ oder „beste Serien auf Prime“ anzeigen lassen.<br><button class="btn klein" type="button" data-zu="einst">Zu den Einstellungen</button></div>`; $('ent-filter').style.display='none'; $('ent-ergebnis').innerHTML=''; return; }
  $('ent-hinweis').innerHTML=''; $('ent-filter').style.display='';
  const chips = (liste, aktiv, attr) => liste.map(([w,n])=>`<button class="chip ${w===aktiv?'an':''}" data-${attr}="${esc(w)}" type="button">${esc(n)}</button>`).join('');
  try {
    if(!entDienste){ const d = await tmdb('/watch/providers/movie', {watch_region:'DE'}); entDienste = (d.results||[]).sort((a,b)=>(a.display_priorities?.DE??a.display_priority??99)-(b.display_priorities?.DE??b.display_priority??99)).slice(0,14).map(p=>[String(p.provider_id), p.provider_name]); }
    if(!entGenres[entTyp]){ const g = await tmdb(`/genre/${entTyp}/list`); entGenres[entTyp] = (g.genres||[]).map(x=>[String(x.id), x.name]); }
  } catch(e){ $('ent-ergebnis').innerHTML = '<div class="leer">Konnte nicht geladen werden. Bist du online?</div>'; return; }
  if(entGenre && !entGenres[entTyp].some(([w])=>w===entGenre)) entGenre='';
  if(entDienst==='abos' && !einstellungen.abos.length) entDienst = '';
  $('ent-dienst').innerHTML = chips([['','Alle'], ...(einstellungen.abos.length ? [['abos','⭐ Meine Abos']] : []), ...entDienste], entDienst, 'dienst');
  $('ent-genre').innerHTML = chips([['','Alle'], ...entGenres[entTyp]], entGenre, 'genre');
  $('ent-zeit').innerHTML = chips(ZEITEN, entZeit, 'zeit');
  if(neu){ entSeite = 1; $('ent-ergebnis').innerHTML = '<div class="laden">Wird geladen …</div>'; }
  const nr = ++entNr; entLaedt = true;
  const datumsFeld = entTyp==='movie' ? 'primary_release_date' : 'first_air_date';
  const p = {page:String(entSeite), include_adult:'false', sort_by: entSort==='bewertung'?'vote_average.desc':(entSort==='neu'?datumsFeld+'.desc':'popularity.desc'), watch_region:'DE'};
  if(entSort==='bewertung') p['vote_count.gte'] = entTyp==='movie' ? '300' : '150';
  if(entSort==='neu'){ p[datumsFeld+'.lte'] = heute(); p['vote_count.gte'] = '5'; }
  if(entDienst){ p.with_watch_providers = entDienst==='abos' ? aboIds().join('|') : entDienst; p.with_watch_monetization_types = 'flatrate'; }
  if(entGenre) p.with_genres = entGenre;
  if(entZeit){ const [von,bis] = entZeit.split('-'); if(von) p[datumsFeld+'.gte'] = von+'-01-01'; if(bis) p[datumsFeld+'.lte'] = bis+'-12-31'; }
  try {
    const d = await tmdb(`/discover/${entTyp}`, p); if(nr!==entNr) return; entLaedt = false;
    let t = (d.results||[]).map(r=>ausTmdb({...r, media_type:entTyp}));
    if($('ent-ohne').checked) t = t.filter(x=>finde(x)?.status!=='gesehen');
    const mehr = entSeite < (d.total_pages||1) && entSeite < 20;
    const html = t.map(kachel).join('');
    const ziel = $('ent-ergebnis');
    if(entSeite===1) ziel.innerHTML = (t.length||mehr) ? `<div class="raster" id="ent-raster">${html}</div>` : '<div class="leer">Nichts gefunden. Versuche andere Filter.</div>';
    else $('ent-raster').insertAdjacentHTML('beforeend', html);
    $('ent-mehr')?.remove();
    if(mehr) ziel.insertAdjacentHTML('beforeend', '<div style="text-align:center;margin:16px 0"><button class="btn zwei" id="ent-mehr" type="button">Mehr laden</button></div>');
  } catch(e){ if(nr===entNr){ entLaedt = false; if(entSeite>1 && $('ent-mehr')){ entSeite--; $('ent-mehr').textContent = 'Keine Verbindung – nochmal versuchen'; } else $('ent-ergebnis').innerHTML = '<div class="leer">Konnte nicht geladen werden. Bist du online?</div>'; } }
}
document.addEventListener('click', ev => {
  const b = ev.target.closest('#ent-filter [data-typ],#ent-filter [data-dienst],#ent-filter [data-genre],#ent-filter [data-zeit],#ent-filter [data-sort]');
  if(b){ const ds = b.dataset; if('typ' in ds) entTyp = ds.typ; if('dienst' in ds){ entDienst = ds.dienst; try { localStorage.setItem(PK('filmarchiv-ent-dienst'), JSON.stringify(entDienst)); } catch(e){} } if('genre' in ds) entGenre = ds.genre; if('zeit' in ds) entZeit = ds.zeit; if('sort' in ds) entSort = ds.sort;
    if('typ' in ds) document.querySelectorAll('#ent-typ .chip').forEach(c=>c.classList.toggle('an', c.dataset.typ===entTyp));
    if('sort' in ds) document.querySelectorAll('#ent-sort .chip').forEach(c=>c.classList.toggle('an', c.dataset.sort===entSort));
    entdecken(true); return; }
  if(ev.target.closest('#ent-mehr')){ if(entLaedt) return; ev.target.closest('#ent-mehr').textContent='Lädt …'; entSeite++; entdecken(false); }
});
$('ent-ohne').addEventListener('change', ()=>entdecken(true));

async function trends(){
  if(tmdbKey){ const d = await tmdb('/trending/all/week'); return (d.results||[]).filter(r=>r.media_type==='movie'||r.media_type==='tv').map(ausTmdb); }
  const [f,s] = await Promise.allSettled([cine('/catalog/movie/top.json'), cine('/catalog/series/top.json')]);
  const a = f.status==='fulfilled' ? (f.value.metas||[]).slice(0,12).map(m=>ausCine(m,'movie')) : [];
  const b = s.status==='fulfilled' ? (s.value.metas||[]).slice(0,12).map(m=>ausCine(m,'series')) : [];
  const out=[]; for(let i=0;i<12;i++){ if(a[i])out.push(a[i]); if(b[i])out.push(b[i]); } return out;
}

const folgeKurz = f => f ? {s:f.season_number, e:f.episode_number, datum:f.air_date||'', name:f.name||''} : null;
async function details(t, ohneImdb){
  if(t.quelle==='tmdb'){
    const typ = t.typ==='serie' ? 'tv' : 'movie';
    const extra = typ==='tv' ? 'credits,watch/providers,external_ids,videos,content_ratings,recommendations' : 'credits,watch/providers,external_ids,videos,release_dates,recommendations';
    const d = await tmdb(`/${typ}/${t.id}`, {append_to_response: extra, include_video_language:'de,en'});
    const imdb = d.external_ids?.imdb_id || d.imdb_id || '';
    let fsk = '';
    if(typ==='movie'){ const de=(d.release_dates?.results||[]).find(x=>x.iso_3166_1==='DE'); fsk = de?.release_dates?.map(x=>x.certification).find(Boolean) || ''; }
    else { fsk = (d.content_ratings?.results||[]).find(x=>x.iso_3166_1==='DE')?.rating || ''; }
    const videos = d.videos?.results || [];
    const trailer = videos.find(v=>v.site==='YouTube'&&v.type==='Trailer'&&v.iso_639_1==='de') || videos.find(v=>v.site==='YouTube'&&v.type==='Trailer') || videos.find(v=>v.site==='YouTube');
    const crew = d.credits?.crew || [];
    const regie = typ==='tv' ? (d.created_by||[]).map(p=>p.name) : crew.filter(p=>p.job==='Director').map(p=>p.name);
    const anbieter = d['watch/providers']?.results?.DE || null;
    const det = {
      ...t, titel: d.title||d.name||t.titel, original: d.original_title||d.original_name||'', jahr: jahr(d.release_date||d.first_air_date)||t.jahr,
      poster: d.poster_path ? IMG+'w500'+d.poster_path : t.poster, hintergrund: d.backdrop_path ? IMG+'w1280'+d.backdrop_path : '',
      beschreibung: d.overview || '', slogan: d.tagline || '', genres: (d.genres||[]).map(g=>g.name),
      laufzeit: typ==='movie' ? d.runtime : ((d.episode_run_time||[])[0] || d.last_episode_to_air?.runtime || null), staffeln: d.number_of_seasons, folgen: d.number_of_episodes,
      status: d.status, fsk, imdb, tmdbWert: d.vote_average, tmdbStimmen: d.vote_count,
      regie, regieLabel: typ==='tv'?'Erfunden von':'Regie',
      besetzung: [...crew.filter(p=>typ==='movie'&&p.job==='Director').map(p=>({id:p.id, name:p.name, rolle:'Regie', bild:p.profile_path?IMG+'w185'+p.profile_path:''})),
                  ...(d.credits?.cast||[]).slice(0,15).map(p=>({id:p.id, name:p.name, rolle:p.character, bild:p.profile_path?IMG+'w185'+p.profile_path:''}))],
      aehnlich: (d.recommendations?.results||[]).slice(0,12).map(r=>ausTmdb({...r, media_type:r.media_type||typ})),
      anbieter, trailer: trailer ? 'https://www.youtube.com/watch?v='+trailer.key : '',
      land: (d.production_countries||[]).map(c=>c.name).join(', '), sender: (d.networks||[]).map(n=>n.name).join(', ')
    };
    if(typ==='tv'){
      det.staffelInfo = (d.seasons||[]).filter(s=>s.season_number>0 && s.episode_count>0).map(s=>({n:s.season_number, anzahl:s.episode_count, name:s.name}));
      det.letzteFolge = folgeKurz(d.last_episode_to_air);
      det.naechsteFolge = folgeKurz(d.next_episode_to_air);
    }
    // IMDb-Bewertung zusätzlich holen
    if(imdb && !ohneImdb){ try { const c = await cine(`/meta/${typ==='tv'?'series':'movie'}/${imdb}.json`); det.imdbWert = Number(c.meta?.imdbRating)||null; } catch(e){} }
    return det;
  }
  const typ = t.typ==='serie' ? 'series' : 'movie';
  const c = await cine(`/meta/${typ}/${t.id}.json`); const m = c.meta || {};
  return { ...t, titel:m.name||t.titel, jahr: jahr(m.releaseInfo)||t.jahr, poster: m.poster||t.poster, hintergrund: m.background||'',
    beschreibung: m.description||'', genres: m.genres||m.genre||[], laufzeit: parseInt(m.runtime)||null, imdb: m.id, imdbWert: Number(m.imdbRating)||null,
    regie: m.director||[], regieLabel:'Regie', besetzung: (m.cast||[]).slice(0,15).map(n=>({name:n, rolle:'', bild:''})),
    anbieter:null, trailer: (m.trailers||[])[0]?.source ? 'https://www.youtube.com/watch?v='+m.trailers[0].source : '', englisch:true, land: m.country||'' };
}

/* ---------- Eigene Liste ---------- */
// Schneller Zugriff: Schlüssel → Eintrag
let index = new Map();
function neuIndex(){ index = new Map(); for(const e of liste){ index.set(e.key, e); if(e.imdb) index.set('imdb:'+e.imdb, e); } }
neuIndex();
function finde(t){ if(!t) return null; return index.get(t.key) || (t.imdb && index.get('imdb:'+t.imdb)) || null; }
// Infos aus der Datenbank eintragen – zählt nicht als Änderung durch den Nutzer
function infosEintragen(e, t){
  const vor = JSON.stringify(e), setz = (k, w) => { if(w !== undefined && w !== null && w !== '' && !(Array.isArray(w) && !w.length)) e[k] = w; };
  setz('titel', t.titel); setz('jahr', t.jahr); setz('imdb', t.imdb); setz('laufzeit', t.laufzeit); setz('genres', t.genres); setz('imdbWert', t.imdbWert); setz('staffelInfo', t.staffelInfo);
  if(t.poster) e.poster = t.poster.replace('/w500/', '/w342/');
  if(t.letzteFolge !== undefined) e.letzteFolge = t.letzteFolge;
  if(t.naechsteFolge !== undefined) e.naechsteFolge = t.naechsteFolge;
  if(t.status && t.typ==='serie' && !['gesehen','merken','liste'].includes(t.status)) e.serienStatus = t.status;
  if(t.anbieter !== undefined) anbieterMerken(e, t.anbieter?.flatrate);
  if(JSON.stringify(e) === vor) return false;
  e.infoT = Date.now(); return true;
}
function anbieterMerken(e, fl){ e.anbieterJetzt = (fl||[]).map(p=>p.provider_name); }
function auffrischen(t){ const e = finde(t); if(e && infosEintragen(e, t)){ neuIndex(); sichern(true); } }
function speichereEintrag(t, felder){
  let e = finde(t);
  if(!e){ e = {key:t.key, quelle:t.quelle, id:t.id, imdb:t.imdb||'', typ:t.typ, titel:t.titel, jahr:t.jahr, poster:t.poster, hinzu:new Date().toISOString()}; liste.push(e); delete geloescht[t.key]; }
  if(t !== e) infosEintragen(e, t);
  Object.assign(e, felder); e.geaendert = Date.now();
  neuIndex(); sichern(); if(t.beschreibung !== undefined && t !== e) offSpeichern({...t, key:e.key}); return e;
}
function entferne(t){ const e = finde(t); if(e){ liste = liste.filter(x=>x!==e); geloescht[e.key] = Date.now(); neuIndex(); sichern(); } }
const sichtbar = e => e.status==='gesehen' || e.status==='merken';

/* ---------- Darstellung ---------- */
function posterHTML(url, typ){ return `<div class="poster">${url?`<img src="${esc(url)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">`:''}${url?'':(typ==='serie'?'📺':'🎬')}</div>`; }
const markeHTML = e => e.status==='gesehen' ? '<span class="marke">✓ Gesehen</span>' : '<span class="marke m">Gemerkt</span>';
function kachel(t){
  const e = finde(t), m = e && sichtbar(e) ? markeHTML(e) : '';
  const kurz = {key:t.key, quelle:t.quelle, id:t.id, imdb:t.imdb, typ:t.typ, titel:t.titel, jahr:t.jahr, poster:t.poster};
  return `<button class="kachel" type="button" data-t='${esc(JSON.stringify(kurz))}'>${m}${posterHTML(t.poster,t.typ)}<div class="t">${esc(t.titel)}</div><div class="j">${esc([t.jahr, t.typ==='serie'?'Serie':'Film'].filter(Boolean).join(' · '))}</div></button>`;
}
const kachelPlus = (t, zusatz) => kachel(t).slice(0, -9) + zusatz + '</button>';
const aboNamen = e => (e.anbieterJetzt||[]).filter(n => !einstellungen.abos.length || einstellungen.abos.some(a=>a.name===n));
const wertFmt = w => Number(w).toLocaleString('de-DE',{minimumFractionDigits:1,maximumFractionDigits:1});
function zeile(e, datumAnzeige){
  const fz = e.typ==='serie' ? folgenZahl(e) : 0;
  const teile = e.status==='gesehen'
    ? [e.dienst, fz ? `${fz} Folge${fz>1?'n':''}` : (e.typ==='serie' ? 'Serie' : ''), e.sterne?'★'.repeat(e.sterne):'', e.notiz]
    : [e.typ==='serie'?'Serie':'Film', e.jahr, aboNamen(e).length ? '▶ ' + aboNamen(e).join(', ') : ''];
  const u = teile.filter(Boolean).map(esc).join(' · ');
  const imdb = e.imdbWert ? `<span class="imdb klein">IMDb</span> ${wertFmt(e.imdbWert)}` : '';
  const kurz = {key:e.key, quelle:e.quelle, id:e.id, imdb:e.imdb, typ:e.typ, titel:e.titel, jahr:e.jahr, poster:e.poster};
  return `<button class="zeile" type="button" data-t='${esc(JSON.stringify(kurz))}'><div class="mini">${posterHTML(e.poster,e.typ)}</div><div class="mitte"><div class="t">${esc(e.titel)}${e.jahr&&e.status==='gesehen'?` <span style="color:var(--leise);font-weight:500">(${esc(e.jahr)})</span>`:''}</div><div class="u">${u}${imdb ? (u?' · ':'') + imdb : ''}</div></div>${e.status==='gesehen'?`<div class="d">${esc(datumDE(datumAnzeige || e.datum))}</div>`:''}</button>`;
}
document.addEventListener('click', ev => { const b = ev.target.closest('[data-t]'); if(b){ try { oeffne(JSON.parse(b.dataset.t)); } catch(e){} } });

function hinweisSchluessel(){
  $('schluessel-hinweis').innerHTML = tmdbKey ? '' : `<div class="hinweisbox"><b>Tipp:</b> Trage in den Einstellungen deinen kostenlosen TMDB-Schlüssel ein. Dann bekommst du deutsche Beschreibungen und siehst, bei welchem Streaming-Dienst ein Titel läuft.<br><button class="btn klein" type="button" data-zu="einst">Zu den Einstellungen</button></div>`;
}
document.addEventListener('click', ev => { const b = ev.target.closest('[data-zu]'); if(!b) return; zeigeSeite(b.dataset.zu); if(b.dataset.sprung) $(b.dataset.sprung).scrollIntoView({block:'center'}); });

let suchNr = 0, suchTimer;
let suchSeite = 1;
async function zeigeSuche(){
  const text = $('q').value.trim(); const nr = ++suchNr; const ziel = $('suche-inhalt');
  $('q-weg').classList.toggle('an', !!text);
  if(!text){
    const zuletzt = liste.filter(e=>e.status==='gesehen').sort((a,b)=>(b.datum||'').localeCompare(a.datum||'')).slice(0,12);
    ziel.innerHTML = newsHTML() + bentoHTML() + weiterschauenHTML() + (zuletzt.length?`<h2>Zuletzt gesehen</h2>${leiste(zuletzt.map(kachel).join(''))}`:'') + `<h2>${tmdbKey?'Diese Woche beliebt':'Beliebte Filme & Serien'}</h2><div class="laden">Wird geladen …</div>`;
    try { const t = await trendsMerken(); if(nr!==suchNr) return; ziel.querySelector('.laden').outerHTML = `<div class="raster">${t.map(kachel).join('')}</div>`; }
    catch(e){ if(nr!==suchNr) return; const l=ziel.querySelector('.laden'); if(l) l.textContent = 'Konnte nicht geladen werden. Bist du online?'+(tmdbKey?' Stimmt der TMDB-Schlüssel?':''); }
    return;
  }
  // Zuerst in der eigenen Liste suchen (sofort, auch offline)
  const n = norm(text), rang = e => { const t = norm(e.titel); return t===n ? 0 : t.startsWith(n) ? 1 : passtName(e.titel, n) ? 2 : 3; };
  const eigene = liste.filter(e => sichtbar(e) && (norm(e.titel).includes(n) || passtName(e.titel, n))).sort((a,b)=>rang(a)-rang(b) || (b.datum||'').localeCompare(a.datum||''));
  const g = eigene.filter(e=>e.status==='gesehen'), m = eigene.filter(e=>e.status==='merken');
  let html = '';
  if(eigene.length) html += `<div class="status ja" style="margin-top:12px">${g.length ? `<b>✓ Ja, schon gesehen</b>${g.slice(0,5).map(e=>`${esc(e.titel)}${e.datum?': am '+esc(datumDE(e.datum)):''}${e.dienst?' bei '+esc(e.dienst):''}`).join('<br>')}${g.length>5?`<br><button class="mehrtext" type="button" data-alle-gesehen>und ${zahlFmt(g.length-5)} weitere in „Gesehen“ zeigen</button>`:''}` : ''}${m.length ? `<b style="${g.length?'margin-top:8px':''}">🔖 Auf deiner Merkliste</b>${m.slice(0,3).map(e=>esc(e.titel)).join('<br>')}` : ''}</div>`;
  ziel.innerHTML = html + `<div class="laden">Suche läuft …</div>`; suchSeite = 1;
  try {
    const {titel:t, personen:p, mehr} = await suchen(text); if(nr!==suchNr) return;
    // Wenn der Suchbegriff eher eine Person ist, Personen zuerst zeigen
    const personZuerst = p.length && passtName(p[0].name, n);
    const ph = p.length ? `<h2>Personen</h2><div class="personen">${p.map(personKachel).join('')}</div>` : '';
    const th = t.length ? `<h2>Filme & Serien</h2><div class="raster" id="such-raster">${t.map(kachel).join('')}</div>${mehr?'<div class="mitte-k"><button class="btn zwei" type="button" id="such-mehr">Mehr laden</button></div>':''}` : '';
    const leer = (!t.length && !p.length) ? `<div class="leer">Nichts gefunden. Prüfe die Schreibweise oder versuche den Originaltitel.</div>` : '';
    ziel.querySelector('.laden').outerHTML = (personZuerst ? ph+th : th+ph) + leer + (tmdbKey ? '' : '<div class="quelle" style="margin-top:14px">Suche nach Schauspielern gibt es mit dem TMDB-Schlüssel (unter „Mehr“).</div>');
  } catch(e){ if(nr!==suchNr) return; const l=ziel.querySelector('.laden'); if(l) l.textContent='Suche fehlgeschlagen. Bist du online?'+(tmdbKey?' Stimmt der TMDB-Schlüssel?':''); }
}
let trendListe = null, trendZeit = 0;
async function trendsMerken(){ if(!trendListe || Date.now()-trendZeit > 30*6e4){ trendListe = await trends(); trendZeit = Date.now(); } return trendListe; }
$('suche-inhalt').addEventListener('click', async ev => {
  if(ev.target.closest('[data-alle-gesehen]')){ filterTyp = filterJahr = filterDienst = ''; $('q-gesehen').value = $('q').value.trim(); zeigeSeite('gesehen'); return; }
  const b = ev.target.closest('#such-mehr'); if(!b || b.disabled) return; b.disabled = true; b.textContent = 'Lädt …'; const nr = suchNr;
  try { const r = await suchen($('q').value.trim(), suchSeite+1); if(nr!==suchNr) return; suchSeite++; $('such-raster').insertAdjacentHTML('beforeend', r.titel.map(kachel).join('')); if(r.mehr){ b.disabled = false; b.textContent = 'Mehr laden'; } else b.remove(); }
  catch(e){ b.disabled = false; b.textContent = 'Keine Verbindung – nochmal versuchen'; }
});
// Jedes eingegebene Wort passt zum Anfang eines Wortes im Namen ("will smit" → "Will Smith")
function passtName(name, n){ const w = norm(name).split(' '); const q = n.split(' ').filter(Boolean); return q.length>0 && q.every(x=>w.some(y=>y.startsWith(x))); }
function markiere(text, n){
  const q = n.split(' ').filter(Boolean); if(!q.length) return esc(text);
  return String(text).split(/(\s+)/).map(wort => { const k = norm(wort); const t = q.find(x=>k.startsWith(x)); if(!t || !k) return esc(wort); const l = Math.min(t.length, wort.length); return `<mark>${esc(wort.slice(0,l))}</mark>${esc(wort.slice(l))}`; }).join('');
}

/* ---------- Vorschläge beim Tippen ---------- */
let vsNr = 0, vsTimer, vsListe = [], vsAktiv = -1;
async function vorschlagDaten(text){
  if(tmdbKey){
    const d = await tmdb('/search/multi', {query:text, include_adult:'false'});
    let r = d.results || [];
    // Tippfehler-Hilfe: nichts gefunden → letztes Wort kürzen
    if(!r.length && text.length > 3){ const kurz = text.slice(0, -1); r = (await tmdb('/search/multi', {query:kurz, include_adult:'false'})).results || []; }
    const personen = r.filter(x=>x.media_type==='person').sort((a,b)=>(b.popularity||0)-(a.popularity||0)).slice(0,3)
      .map(x=>({art:'person', id:x.id, name:x.name, bild:x.profile_path?IMG+'w185'+x.profile_path:'', fach:x.known_for_department, bekannt:(x.known_for||[]).map(k=>k.title||k.name).filter(Boolean).slice(0,2).join(', ')}));
    const titel = r.filter(x=>x.media_type==='movie'||x.media_type==='tv').sort((a,b)=>((b.popularity||0)+(b.vote_count||0)/100)-((a.popularity||0)+(a.vote_count||0)/100)).slice(0,6).map(x=>({art:'titel', t:ausTmdb(x)}));
    return {personen, titel};
  }
  const {titel} = await suchen(text);
  return {personen:[], titel: titel.slice(0,7).map(t=>({art:'titel', t}))};
}
function vsSchliessen(){ $('vorschlaege').classList.remove('an'); vsAktiv = -1; }
async function zeigeVorschlaege(){
  const text = $('q').value.trim(); const nr = ++vsNr; const box = $('vorschlaege');
  if(text.length < 2){ vsSchliessen(); return; }
  const n = norm(text);
  // eigene Liste sofort (auch offline)
  const eigene = liste.filter(e=>passtName(e.titel, n) || norm(e.titel).includes(n)).slice(0,3).map(e=>({art:'titel', t:e, eigen:true}));
  let daten = {personen:[], titel:[]};
  try { daten = await vorschlagDaten(text); } catch(e){}
  if(nr!==vsNr || $('q').value.trim()!==text) return;
  const schon = new Set(eigene.map(x=>x.t.key));
  const titel = daten.titel.filter(x=>!schon.has(x.t.key) && !(x.t.imdb && eigene.some(e=>e.t.imdb===x.t.imdb)));
  // Personen nach oben, wenn der Name zum Eingetippten passt
  const personOben = daten.personen.length && passtName(daten.personen[0].name, n);
  const gruppen = [];
  if(eigene.length) gruppen.push(['In deiner Liste', eigene]);
  if(personOben) gruppen.push(['Personen', daten.personen]);
  if(titel.length) gruppen.push(['Filme & Serien', titel]);
  if(!personOben && daten.personen.length) gruppen.push(['Personen', daten.personen]);
  vsListe = []; let html = '';
  for(const [kopf, eintraege] of gruppen){
    html += `<div class="vkopf">${esc(kopf)}</div>`;
    for(const v of eintraege){
      const i = vsListe.push(v) - 1;
      if(v.art==='person'){
        html += `<button class="vs" type="button" data-vs="${i}" role="option"><div class="vb rund">${v.bild?`<img src="${esc(v.bild)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">`:'👤'}</div><div><div class="vt">${markiere(v.name, n)}</div><div class="vu">${esc([FACH[v.fach]||'', v.bekannt?'bekannt aus '+v.bekannt:''].filter(Boolean).join(' · '))}</div></div></button>`;
      } else {
        const t = v.t; const e = finde(t);
        html += `<button class="vs" type="button" data-vs="${i}" role="option"><div class="vb">${t.poster?`<img src="${esc(t.poster)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">`:(t.typ==='serie'?'📺':'🎬')}</div><div style="min-width:0"><div class="vt">${markiere(t.titel, n)}</div><div class="vu">${esc([t.typ==='serie'?'Serie':'Film', t.jahr].filter(Boolean).join(' · '))}</div></div>${e?.status==='gesehen'?'<span class="vh">✓ Gesehen</span>':(e?.status==='merken'?'<span class="vh" style="background:#7aa7ff;color:#0b1a3a">Gemerkt</span>':'')}</button>`;
      }
    }
  }
  html += `<button class="vs alle" type="button" data-vs="alle">Alle Ergebnisse für „${esc(text)}“ anzeigen</button>`;
  box.innerHTML = vsListe.length ? html : `<div class="vkopf" style="padding:12px">Keine Vorschläge – prüfe die Schreibweise</div>`;
  vsAktiv = -1; box.classList.add('an');
}
function vsWaehlen(i){
  if(i==='alle'){ vsSchliessen(); $('q').blur(); clearTimeout(suchTimer); zeigeSuche(); return; }
  const v = vsListe[i]; if(!v) return; vsSchliessen(); $('q').blur();
  if(v.art==='person') oeffnePerson({id:v.id, name:v.name, bild:v.bild}); else oeffne(v.t);
}
$('vorschlaege').addEventListener('pointerdown', ev => ev.preventDefault()); // Fokus nicht verlieren
$('vorschlaege').addEventListener('click', ev => { const b = ev.target.closest('[data-vs]'); if(b){ ev.stopPropagation(); vsWaehlen(b.dataset.vs==='alle'?'alle':+b.dataset.vs); } });
$('q').addEventListener('keydown', ev => {
  const knoepfe = [...$('vorschlaege').querySelectorAll('[data-vs]')];
  if(ev.key==='ArrowDown' || ev.key==='ArrowUp'){ if(!knoepfe.length) return; ev.preventDefault(); vsAktiv = (vsAktiv + (ev.key==='ArrowDown'?1:-1) + knoepfe.length) % knoepfe.length; knoepfe.forEach((k,j)=>k.classList.toggle('aktiv', j===vsAktiv)); knoepfe[vsAktiv].scrollIntoView({block:'nearest'}); }
  else if(ev.key==='Enter'){ ev.preventDefault(); if(vsAktiv>=0 && knoepfe[vsAktiv]){ const d = knoepfe[vsAktiv].dataset.vs; vsWaehlen(d==='alle'?'alle':+d); } else vsWaehlen('alle'); }
  else if(ev.key==='Escape' && $('vorschlaege').classList.contains('an')){ ev.preventDefault(); vsSchliessen(); }
});
$('q').addEventListener('blur', ()=>setTimeout(vsSchliessen, 150));
$('q').addEventListener('focus', ()=>{ if($('q').value.trim().length>=2 && $('vorschlaege').innerHTML) $('vorschlaege').classList.add('an'); });

$('q').addEventListener('input', ()=>{
  clearTimeout(suchTimer); clearTimeout(vsTimer);
  vsTimer = setTimeout(zeigeVorschlaege, 220);
  suchTimer = setTimeout(zeigeSuche, 700);
});
$('q-weg').addEventListener('click', ()=>{ $('q').value=''; vsSchliessen(); $('vorschlaege').innerHTML=''; zeigeSuche(); $('q').focus(); });

let filterDienst = '';
let filterTyp = '', filterJahr = '', gesehenAnzahl = 150;
const MONATE = ['Januar','Februar','März','April','Mai','Juni','Juli','August','September','Oktober','November','Dezember'];
try { const f = JSON.parse(localStorage.getItem(PK('filmarchiv-filter'))||'{}'); filterTyp = f.typ||''; filterJahr = f.jahr||''; filterDienst = f.dienst||''; } catch(e){}
function filterMerken(){ try { localStorage.setItem(PK('filmarchiv-filter'), JSON.stringify({typ:filterTyp, jahr:filterJahr, dienst:filterDienst})); } catch(e){} }
let gesehenSort = lade(PK('filmarchiv-sort'), {}).g || 'datum', listenSort = lade(PK('filmarchiv-sort'), {}).l || 'neu';
const SORT = {name:(a,b)=>a.titel.localeCompare(b.titel,'de'), sterne:(a,b)=>(b.sterne||0)-(a.sterne||0), imdb:(a,b)=>(b.imdbWert||0)-(a.imdbWert||0), jahr:(a,b)=>String(b.jahr||'').localeCompare(String(a.jahr||'')), neu:(a,b)=>(b.hinzu||'').localeCompare(a.hinzu||'')};
const sortieren = s => (a,b) => SORT[s](a,b) || SORT.name(a,b);
function sortMerken(){ ablegen(PK('filmarchiv-sort'), {g:gesehenSort, l:listenSort}); }
function bannerZeigen(){
  const offen = tmdbKey ? offenZahl() : 0;
  $('gesehen-banner').innerHTML = vervollstLaeuft ? `<div class="hinweisbox">🔧 Infos werden ergänzt: ${zahlFmt(vervollstStand.fertig)} von ${zahlFmt(vervollstStand.gesamt)}<div class="balken"><i style="width:${vervollstStand.gesamt?vervollstStand.fertig/vervollstStand.gesamt*100:0}%"></i></div></div>`
    : offen ? `<div class="hinweisbox"><b>${zahlFmt(offen)} Titel ohne vollständige Infos.</b> Die App kann Plakat, Laufzeit, Genres und IMDb ergänzen und Serienfolgen zuordnen.<br><button class="btn klein" type="button" id="banner-vervollst">🔧 Jetzt vervollständigen</button></div>` : '';
}
const zahlFmt = z => z.toLocaleString('de-DE');
function zeigeGesehen(){
  const alle = liste.filter(e=>e.status==='gesehen');
  const jahrJetzt = String(new Date().getFullYear());
  const passtTyp = e => !filterTyp || (filterTyp==='serie' ? e.typ==='serie' : e.typ!=='serie');
  const passtJahr = e => !filterJahr || tage(e).some(d=>d.startsWith(filterJahr));
  const tagIm = e => { if(!filterJahr) return e.datum||''; return tage(e).filter(d=>d.startsWith(filterJahr)).sort().pop() || e.datum || ''; };
  const passtDienst = e => !filterDienst || e.dienst===filterDienst;

  // Kacheln oben: antippen setzt den Filter
  const jahrKachel = filterJahr || jahrJetzt;
  $('zahlen').innerHTML =
    `<button type="button" class="zahl ${!filterTyp&&!filterJahr&&!filterDienst?'an':''}" data-kachel="alle"><b>${zahlFmt(alle.length)}</b><span>Gesehen gesamt</span></button>`+
    `<button type="button" class="zahl ${filterTyp?'an':''}" data-kachel="typ"><b>${zahlFmt(alle.filter(e=>e.typ!=='serie'&&passtJahr(e)).length)} / ${zahlFmt(alle.filter(e=>e.typ==='serie'&&passtJahr(e)).length)}</b><span>Filme / Serien${filterJahr?' '+filterJahr:''}</span></button>`+
    `<button type="button" class="zahl ${filterJahr?'an':''}" data-kachel="jahr"><b>${zahlFmt(alle.filter(e=>tage(e).some(d=>d.startsWith(jahrKachel))&&passtTyp(e)).length)}</b><span>Im Jahr ${jahrKachel}</span></button>`;

  // Art: Alle / Filme / Serien (Zahlen passend zum gewählten Jahr)
  const basisTyp = alle.filter(e=>passtJahr(e)&&passtDienst(e));
  const typen = [['','Alle',basisTyp.length],['film','🎬 Filme',basisTyp.filter(e=>e.typ!=='serie').length],['serie','📺 Serien',basisTyp.filter(e=>e.typ==='serie').length]];
  $('filter-typ').innerHTML = typen.map(([w,n,z])=>`<button class="chip ${w===filterTyp?'an':''}" data-ftyp="${w}" type="button">${n}<small>${zahlFmt(z)}</small></button>`).join('');

  // Jahr: alle Jahre, in denen etwas gesehen wurde (neueste zuerst)
  const basisJahr = alle.filter(e=>passtTyp(e)&&passtDienst(e));
  const jahre = {}; basisJahr.forEach(e=>{ for(const j of new Set(tage(e).map(d=>d.slice(0,4)))) if(/^\d{4}$/.test(j)) jahre[j]=(jahre[j]||0)+1; });
  if(filterJahr && !jahre[filterJahr]) jahre[filterJahr] = 0;
  $('filter-jahr').innerHTML = [`<button class="chip ${filterJahr?'':'an'}" data-fjahr="" type="button">Alle</button>`,
    ...Object.keys(jahre).sort((a,b)=>b.localeCompare(a)).map(j=>`<button class="chip ${j===filterJahr?'an':''}" data-fjahr="${j}" type="button">${j}<small>${zahlFmt(jahre[j])}</small></button>`)].join('');
  const aktiverJahrChip = $('filter-jahr').querySelector('.chip.an'); if(aktiverJahrChip && filterJahr) aktiverJahrChip.scrollIntoView({block:'nearest', inline:'center'});

  // Streaming-Dienst
  const basisDienst = alle.filter(e=>passtTyp(e)&&passtJahr(e));
  const dienste = {}; basisDienst.forEach(e=>{ if(e.dienst) dienste[e.dienst]=(dienste[e.dienst]||0)+1; });
  const dienstNamen = Object.keys(dienste).sort((a,b)=>dienste[b]-dienste[a]);
  if(filterDienst && !dienste[filterDienst]) filterDienst='';
  $('filter-dienst-block').style.display = dienstNamen.length>1 ? '' : 'none';
  $('filter-gesehen').innerHTML = [`<button class="chip ${filterDienst?'':'an'}" data-dienst="" type="button">Alle</button>`, ...dienstNamen.map(d=>`<button class="chip ${d===filterDienst?'an':''}" data-dienst="${esc(d)}" type="button">${esc(d)}<small>${zahlFmt(dienste[d])}</small></button>`)].join('');

  // Liste
  const n = norm($('q-gesehen').value);
  const sicht = alle.filter(e=>passtTyp(e)&&passtJahr(e)&&passtDienst(e)&&(!n||norm(e.titel).includes(n))).map(e=>({e, tag:tagIm(e)})).sort(gesehenSort==='datum' ? (a,b)=>b.tag.localeCompare(a.tag) : (a,b)=>sortieren(gesehenSort)(a.e,b.e));
  bannerZeigen();
  $('sort-gesehen').value = gesehenSort;
  const aktiv = filterTyp||filterJahr||filterDienst||n;
  $('treffer-gesehen').innerHTML = aktiv ? `<span>${zahlFmt(sicht.length)} ${sicht.length===1?'Eintrag':'Einträge'}</span><button type="button" id="filter-weg">✕ Filter zurücksetzen</button>` : '';
  if(!sicht.length){ $('liste-gesehen').innerHTML = `<div class="leer">${alle.length?'Keine Treffer für diese Filter.':'Noch nichts als gesehen markiert.<br>Suche einen Titel und tippe auf „Gesehen“.'}</div>`; return; }
  // nach Monat gruppiert, mit Anzahl pro Monat
  const proMonat = {}; sicht.forEach(({tag})=>{ const m=tag.slice(0,7); proMonat[m]=(proMonat[m]||0)+1; });
  let html = '', letzter = null;
  for(const {e, tag} of sicht.slice(0, gesehenAnzahl)){
    const m = tag.slice(0,7);
    if(gesehenSort==='datum' && m!==letzter){ letzter = m; const [y,mo] = m.split('-'); html += `<div class="monat"><span>${mo?MONATE[+mo-1]+' '+y:'Ohne Datum'}</span><span>${zahlFmt(proMonat[m])}</span></div>`; }
    html += zeile(e, tag);
  }
  if(sicht.length > gesehenAnzahl) html += `<div style="text-align:center;margin:14px 0"><button class="btn zwei" type="button" id="gesehen-mehr">Weitere anzeigen (${zahlFmt(sicht.length-gesehenAnzahl)} übrig)</button></div>`;
  $('liste-gesehen').innerHTML = html;
}
document.addEventListener('click', ev=>{ if(ev.target.closest('#banner-vervollst')){ vervollstaendigen(); setTimeout(zeigeGesehen, 300); } });
document.addEventListener('click', ev=>{
  const t = ev.target.closest('[data-ftyp],[data-fjahr],[data-kachel],#filter-weg,#gesehen-mehr');
  if(!t || !t.closest('#s-gesehen')) return;
  if(t.id==='gesehen-mehr'){ gesehenAnzahl += 300; zeigeGesehen(); return; }
  if(t.id==='filter-weg'){ filterTyp=''; filterJahr=''; filterDienst=''; $('q-gesehen').value=''; }
  else if('ftyp' in t.dataset) filterTyp = t.dataset.ftyp;
  else if('fjahr' in t.dataset) filterJahr = t.dataset.fjahr;
  else if(t.dataset.kachel==='alle'){ filterTyp=''; filterJahr=''; filterDienst=''; }
  else if(t.dataset.kachel==='typ') filterTyp = filterTyp==='' ? 'film' : (filterTyp==='film' ? 'serie' : '');
  else if(t.dataset.kachel==='jahr') filterJahr = filterJahr ? '' : String(new Date().getFullYear());
  gesehenAnzahl = 150; filterMerken(); zeigeGesehen();
});
$('filter-gesehen').addEventListener('click', ev=>{ const b=ev.target.closest('[data-dienst]'); if(b){ filterDienst=b.dataset.dienst; gesehenAnzahl=150; filterMerken(); zeigeGesehen(); } });
$('q-gesehen').addEventListener('input', ()=>{ gesehenAnzahl=150; zeigeGesehen(); });

$('sort-gesehen').addEventListener('change', ev=>{ gesehenSort = ev.target.value; gesehenAnzahl = 150; sortMerken(); zeigeGesehen(); });
$('sort-listen').addEventListener('change', ev=>{ listenSort = ev.target.value; sortMerken(); zeigeListen(); });

let aktuelleSeite = 'suche';
function zeigeSeite(s){
  aktuelleSeite = s;
  document.querySelectorAll('.seite').forEach(x=>x.classList.toggle('an', x.id==='s-'+s));
  document.querySelectorAll('nav.unten button').forEach(b=>b.classList.toggle('an', b.dataset.seite===s));
  if(s==='gesehen') zeigeGesehen(); if(s==='merken') zeigeListen(); if(s==='stat') zeigeStatistik(); if(s==='einst') zeigeEinst();
  if(s==='suche') zeigeSuche();
  if(s==='entdecken' && (!$('ent-raster') || !tmdbKey)) entdecken(true);
  window.scrollTo(0,0);
}
document.querySelectorAll('nav.unten button').forEach(b=>b.addEventListener('click',()=>zeigeSeite(b.dataset.seite)));

/* ---------- Detailansicht ---------- */
let aktuell = null, detailLaedt = false; const stapel = []; const zwischenspeicher = new Map();
function oeffne(t){ stapel.push({art:'titel', t}); history.pushState({detail:stapel.length}, '', '#titel'); zeigeOben(); }
function oeffnePerson(p){ stapel.push({art:'person', p}); history.pushState({detail:stapel.length}, '', '#titel'); zeigeOben(); }
document.addEventListener('click', ev => { const b = ev.target.closest('[data-p]'); if(b){ try { oeffnePerson(JSON.parse(b.dataset.p)); } catch(e){} } });
function zeigeOben(){
  const oben = stapel[stapel.length-1]; if(!oben){ schliesse(); return; }
  $('detail').classList.add('an'); document.body.style.overflow='hidden'; $('detail').scrollTop = 0;
  if(oben.art==='person') ladePerson(oben); else ladeTitel(oben);
}
async function ladeTitel(eintrag){
  const t = eintrag.t; aktuell = t;
  const vorher = zwischenspeicher.get(t.key);
  if(vorher){ aktuell = vorher; detailLaedt = false; zeichneDetail(vorher, false); return; }
  detailLaedt = true; zeichneDetail(t, true);
  try { const quelle = (t.quelle==='tmdb' || t.quelle==='cine') ? t : await aufloesen(t);
    const d = await details(quelle); zwischenspeicher.set(t.key, d); zwischenspeicher.set(d.key, d);
    if(finde(d)){ auffrischen(d); offSpeichern({...d, key:finde(d).key}); }
    if(aktuell!==t) return; aktuell = d; detailLaedt = false; zeichneDetail(d, false);
  } catch(err){
    const o = await offLesen(t.key); if(aktuell!==t) return; detailLaedt = false;
    if(o){ aktuell = {...o, offline:true}; zeichneDetail(aktuell, false); return; }
    const l = $('detail-inhalt').querySelector('.laden'); if(!l) return;
    if(err.message==='UNKLAR'){ l.innerHTML = '<b>Dieser Titel ist noch keinem Film zugeordnet.</b><br>Wähle selbst den richtigen aus:<br><button class="btn klein" type="button" style="margin-top:10px">✎ Film auswählen</button>'; l.querySelector('button').onclick = () => korrektur(finde(t)); }
    else l.textContent = 'Infos konnten nicht geladen werden. Bist du online?';
  }
}
async function ladePerson(eintrag){
  const p = eintrag.p; aktuell = p;
  $('detail-inhalt').innerHTML = `<div class="pkopf"><div class="pbild">${p.bild?`<img src="${esc(p.bild)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">`:'👤'}</div><div><h3>${esc(p.name)}</h3></div></div><div class="dinhalt"><div class="laden">Wird geladen …</div></div>`;
  if(!tmdbKey){ $('detail-inhalt').querySelector('.laden').textContent = 'Für Infos zu Personen bitte den TMDB-Schlüssel in den Einstellungen eintragen.'; return; }
  try {
    const d = zwischenspeicher.get('person:'+p.id) || await personDaten(p); zwischenspeicher.set('person:'+p.id, d);
    if(aktuell!==p) return; zeichnePerson(d);
  } catch(e){ if(aktuell===p){ const l=$('detail-inhalt').querySelector('.laden'); if(l) l.textContent='Infos konnten nicht geladen werden. Bist du online?'; } }
}
let personSort = 'neu';
function zeichnePerson(d){
  const alter = (von, bis) => { if(!von) return ''; const a=new Date(von), b=bis?new Date(bis):new Date(); let j=b.getFullYear()-a.getFullYear(); if(b<new Date(b.getFullYear(),a.getMonth(),a.getDate())) j--; return j; };
  const fakten = [['Bekannt für', FACH[d.fach]||d.fach||''], ['Geboren', d.geburt ? datumDE(d.geburt)+(d.tod?'':` (${alter(d.geburt)} Jahre)`) : ''], ['Gestorben', d.tod ? `${datumDE(d.tod)} (${alter(d.geburt,d.tod)} Jahre)` : ''], ['Geburtsort', d.ort||'']].filter(x=>x[1]);
  const werke = d.werke.slice().sort(personSort==='neu' ? (a,b)=>(b.jahr||'9999').localeCompare(a.jahr||'9999') : (a,b)=>b.pop-a.pop);
  const g = werke.filter(w=>finde(w)?.status==='gesehen').length;
  $('detail-inhalt').innerHTML = `
    <div class="pkopf"><div class="pbild">${d.bild?`<img src="${esc(d.bild)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">`:'👤'}</div>
      <div style="min-width:0"><h3>${esc(d.name)}</h3><dl class="fakten">${fakten.map(([k,v])=>`<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl></div></div>
    <div class="dinhalt">
      ${d.bio?`<div class="abschnitt"><h4>Biografie</h4><p class="text kurz" id="bio">${esc(d.bio)}</p><button class="mehrtext" type="button" id="bio-mehr">Mehr lesen</button>${d.bioEnglisch?'<div class="quelle">Auf Deutsch nicht vorhanden, daher auf Englisch.</div>':''}</div>`:''}
      <div class="status ${g?'ja':''}"><b>${g ? `Du hast ${g} von ${werke.length} Titeln gesehen` : `${werke.length} Filme & Serien`}</b>${g?'Grün markiert = schon gesehen':'Davon hast du noch keinen als gesehen markiert.'}</div>
      <div class="filter"><button class="chip ${personSort==='neu'?'an':''}" data-psort="neu" type="button">Neueste zuerst</button><button class="chip ${personSort==='bekannt'?'an':''}" data-psort="bekannt" type="button">Bekannteste zuerst</button></div>
      <div class="raster">${werke.map(w=>kachelPlus(w, w.rolle?`<div class="j" style="font-style:italic">${esc(w.rolle)}</div>`:'')).join('')}</div>
    </div>`;
  $('bio-mehr')?.addEventListener('click', ev=>{ $('bio').classList.remove('kurz'); ev.target.remove(); });
  document.querySelectorAll('[data-psort]').forEach(b=>b.onclick=()=>{ personSort=b.dataset.psort; zeichnePerson(d); });
}
function schliesse(){ $('detail').classList.remove('an'); document.body.style.overflow=''; aktuell=null; stapel.length=0;
  const y = window.scrollY; // Liste auffrischen, ohne die Stelle zu verlieren
  if(aktuelleSeite==='gesehen') zeigeGesehen(); else if(aktuelleSeite==='merken') zeigeListen(); else if(aktuelleSeite==='stat') zeigeStatistik(); else if(aktuelleSeite==='suche' && !$('q').value.trim()) zeigeSuche(); else if(aktuelleSeite==='einst') zeigeEinst(); else markenNeu();
  window.scrollTo(0, y); }
$('detail-zu').addEventListener('click', ()=>{ if(location.hash==='#titel') history.back(); else schliesse(); });
window.addEventListener('popstate', ()=>{
  if(fenster.length){ fensterWeg(); return; }
  if(!$('detail').classList.contains('an')) return;
  stapel.pop();
  if(stapel.length && location.hash==='#titel') zeigeOben(); else schliesse();
});

function anbieterHTML(a, titel){
  const js = `https://www.justwatch.com/de/Suche?q=${encodeURIComponent(titel)}`;
  if(a === undefined) return `<p class="text klein">Ohne Internet nicht verfügbar.</p>`;
  if(!a) return tmdbKey ? `<p class="text" style="font-size:14px">Aktuell bei keinem Streaming-Dienst in Deutschland gefunden.</p><a class="btn zwei klein" href="${js}" target="_blank" rel="noopener">Bei JustWatch prüfen ↗</a>`
    : `<p class="text" style="font-size:14px">Mit TMDB-Schlüssel (Einstellungen) siehst du hier direkt, wo der Titel läuft.</p><a class="btn zwei klein" href="${js}" target="_blank" rel="noopener">Bei JustWatch nachsehen ↗</a>`;
  const gruppen = [['flatrate','Im Abo enthalten'],['free','Kostenlos'],['ads','Kostenlos mit Werbung'],['rent','Leihen'],['buy','Kaufen']];
  const link = a.link || js;
  const meine = aboIds();
  const imAbo = (a.flatrate||[]).filter(p=>meine.includes(String(p.provider_id))).map(p=>p.provider_name);
  const aboZeile = meine.length ? (imAbo.length ? `<div class="abohinweis ja">⭐ In deinem Abo: <b>${esc(imAbo.join(', '))}</b></div>` : `<div class="abohinweis">Nicht in deinen Abos${a.flatrate?.length ? ' – läuft im Abo bei ' + esc(a.flatrate.map(p=>p.provider_name).join(', ')) : ''}</div>`) : '';
  const teile = gruppen.filter(([k])=>a[k]?.length).map(([k,name])=>`<div class="gruppe"><small>${name}</small><div class="logos">${a[k].map(p=>`<a href="${esc(link)}" target="_blank" rel="noopener" class="${meine.includes(String(p.provider_id))?'meins':''}">${meine.includes(String(p.provider_id))?'⭐ ':''}${p.logo_path?`<img src="${IMG}w92${esc(p.logo_path)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">`:''}${esc(p.provider_name)}</a>`).join('')}</div></div>`);
  return aboZeile + `<div class="anbieter">${teile.join('') || '<p class="text" style="font-size:14px">Aktuell bei keinem Dienst in Deutschland.</p>'}</div><div class="quelle">Streaming-Angebote in Deutschland · Quelle: JustWatch</div>`;
}

function statusHTML(d){
  const e = finde(d);
  if(!e) return `<div class="status" id="detail-status"><b>Noch nicht in deiner Liste</b>Schon angeschaut? Dann markiere den Titel als gesehen.</div>`;
  const listenNamen = (e.listen||[]).map(listenName).filter(Boolean);
  if(e.status==='gesehen'){
    const fz = e.typ==='serie' ? folgenZahl(e) : 0;
    const zeilen = [e.dienst, fz ? `${zahlFmt(fz)} Folge${fz>1?'n':''}` : '', e.sterne?'Meine Bewertung: '+'★'.repeat(e.sterne):'', e.notiz].filter(Boolean).map(esc).join(' · ');
    const s = e.typ!=='serie' ? sichten(e) : [], mal = s.length > 1 ? ` · ${s.length}× geschaut` : '';
    return `<div class="status ja" id="detail-status"><b>✓ ${e.typ==='serie' && e.datum ? 'Zuletzt gesehen' : 'Gesehen'}${e.datum ? ' am '+esc(datumDE(e.datum)) : ''}${mal}</b>${zeilen}${listenNamen.length ? `<br>📋 ${esc(listenNamen.join(', '))}` : ''}</div>`;
  }
  if(e.status==='merken') return `<div class="status" id="detail-status"><b>🔖 Auf deiner Merkliste</b>Noch nicht gesehen.${listenNamen.length ? ` · 📋 ${esc(listenNamen.join(', '))}` : ''}</div>`;
  return `<div class="status" id="detail-status"><b>📋 In deinen Listen</b>${esc(listenNamen.join(', '))}</div>`;
}
function zeichneDetail(d, laden){
  const e = finde(d);
  const meta = [d.typ==='serie'?'Serie':'Film', d.jahr, d.laufzeit?`${d.laufzeit} Min.`:'', d.staffeln?`${d.staffeln} Staffel${d.staffeln>1?'n':''}`:'', d.fsk?`FSK ${d.fsk}`:''].filter(Boolean).concat(d.genres||[]);
  const imdbLink = d.imdb ? `https://www.imdb.com/title/${encodeURIComponent(d.imdb)}/` : `https://www.imdb.com/find/?q=${encodeURIComponent(d.titel)}`;
  const status = statusHTML(d);
  const knoepfe = `<div class="knoepfe">
      <button class="btn" type="button" id="b-gesehen">${e?.status==='gesehen'?'✎ Ändern':'✓ Gesehen'}</button>
      ${e?.status==='gesehen'?'':`<button class="btn zwei" type="button" id="b-merken">${e?.status==='merken'?'🔖 Gemerkt – entfernen':'🔖 Merken'}</button>`}
      ${e?.status==='gesehen' && e.typ!=='serie'?`<button class="btn zwei" type="button" id="b-nochmal">↻ Nochmal gesehen</button>`:''}
      <button class="btn zwei" type="button" id="b-listen">📋 Listen</button>
      ${e?.status==='gesehen'?`<button class="btn zwei" type="button" id="b-entfernen">Aus Liste entfernen</button>`:''}
      ${d.trailer?`<a class="btn zwei" href="${esc(d.trailer)}" target="_blank" rel="noopener">▶ Trailer</a>`:''}
    </div>`;
  const fakten = [[d.regieLabel||'Regie', (d.regie||[]).join(', ')], ['Originaltitel', d.original && d.original!==d.titel ? d.original : ''], ['Folgen', d.folgen||''], ['Status', {'Returning Series':'Läuft noch','Ended':'Beendet','Canceled':'Abgesetzt','In Production':'In Produktion','Released':'Erschienen'}[d.status]||''], ['Sender', d.sender||''], ['Land', d.land||'']].filter(x=>x[1]);
  $('detail-inhalt').innerHTML = `
    <div class="hero" style="${d.hintergrund?`background-image:url('${esc(d.hintergrund)}')`:''}"></div>
    <div class="dkopf">
      <div class="dposter">${posterHTML(d.poster,d.typ)}</div>
      <div class="info">
        <h3>${esc(d.titel)}</h3>
        <div class="meta">${meta.map(m=>`<span>${esc(m)}</span>`).join('')}</div>
        <div class="wertungen">
          ${d.imdbWert?`<a class="wert" href="${esc(imdbLink)}" target="_blank" rel="noopener"><span class="imdb">IMDb</span>${d.imdbWert.toLocaleString('de-DE',{minimumFractionDigits:1,maximumFractionDigits:1})}</a>`:''}
          ${d.tmdbWert?`<span class="wert"><span class="tmdbm">TMDB</span>${d.tmdbWert.toLocaleString('de-DE',{minimumFractionDigits:1,maximumFractionDigits:1})}</span>`:''}
        </div>
      </div>
    </div>
    <div class="dinhalt">
      ${status}${knoepfe}
      ${laden ? '<div class="laden">Infos werden geladen …</div>' : `
        ${d.typ==='serie' && d.staffelInfo?.length && d.quelle==='tmdb' ? `<div class="abschnitt fortschritt" id="fortschritt">${fortschrittHTML(d)}</div>` : ''}
        ${d.offline?'<div class="hinweisbox">📴 Keine Verbindung. Du siehst die gespeicherten Infos.</div>':''}
        ${d.slogan?`<p class="text" style="font-style:italic;color:var(--leise)">„${esc(d.slogan)}“</p>`:''}
        <div class="abschnitt"><h4>Handlung</h4><p class="text">${esc(d.beschreibung || 'Keine Beschreibung vorhanden.')}</p>${d.englisch&&d.beschreibung?'<div class="quelle">Beschreibung auf Englisch. Mit TMDB-Schlüssel auf Deutsch.</div>':''}</div>
        <div class="abschnitt"><h4>Wo läuft das?</h4>${anbieterHTML(d.anbieter, d.titel)}</div>
        ${d.besetzung?.length?`<div class="abschnitt"><h4>Besetzung${d.besetzung[0].id?' <span style="font-weight:400;font-size:12px;color:var(--leise)">· antippen für alle Filme</span>':''}</h4><div class="besetzung">${d.besetzung.map(p=>p.id ? personKachel(p) : `<div class="person"><div class="bild">👤</div><b>${esc(p.name)}</b><span>${esc(p.rolle||'')}</span></div>`).join('')}</div></div>`:''}
        ${d.aehnlich?.length?`<div class="abschnitt"><h4>Ähnliche Titel</h4><div class="raster">${d.aehnlich.map(kachel).join('')}</div></div>`:''}
        ${fakten.length?`<div class="abschnitt"><h4>Fakten</h4><dl class="fakten">${fakten.map(([k,v])=>`<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl></div>`:''}
        <div class="abschnitt"><a class="btn zwei klein" href="${esc(imdbLink)}" target="_blank" rel="noopener">Auf IMDb ansehen ↗</a>${e && tmdbKey ? ' <button class="btn zwei klein" type="button" id="b-korr">✎ Falscher Titel?</button>' : ''}</div>
      `}
    </div>`;
  $('b-gesehen').onclick = () => dialog(d);
  if($('b-nochmal')) $('b-nochmal').onclick = () => dialog(d, true);
  if($('b-korr')) $('b-korr').onclick = () => korrektur(finde(d));
  $('b-listen').onclick = () => listenDialog(d);
  if(!laden && $('fortschritt')) naechsteNameZeigen(d);
  if($('b-merken')) $('b-merken').onclick = () => { if(e?.status==='merken'){ if(e.listen?.length) speichereEintrag(d,{status:'liste'}); else entferne(d); toast('Von der Merkliste entfernt'); } else { speichereEintrag(d,{status:'merken'}); toast('Auf die Merkliste gesetzt'); } zeichneDetail(aktuell||d, laden); };
  if($('b-entfernen')) $('b-entfernen').onclick = () => { if($('b-entfernen').dataset.sicher){ entferne(d); toast('Entfernt'); zeichneDetail(aktuell||d, laden); } else { $('b-entfernen').dataset.sicher='1'; $('b-entfernen').textContent='Wirklich entfernen?'; } };
}

/* ---------- Dialog „Gesehen“ ---------- */
let dlgTitel = null, dlgSterne = 0, dlgNochmal = false, dlgSichten = [], dlgAlt = '';
// Alle Tage, an denen ein Film angeschaut wurde
function sichten(e){ return [...new Set([...(e.verlauf||[]).map(v=>v.d), e.datum].filter(Boolean))].sort(); }
function dialog(d, nochmal){
  dlgTitel = d; dlgNochmal = !!nochmal; const e = finde(d), g = e?.status==='gesehen';
  $('dlg-titel').textContent = (nochmal ? 'Nochmal gesehen: ' : g ? 'Bearbeiten: ' : 'Gesehen: ') + d.titel;
  dlgAlt = g && !nochmal ? (e.datum||'') : ''; $('f-datum').value = g && !nochmal ? dlgAlt : heute(); $('f-datum').max = heute();
  dlgSichten = g && e.typ!=='serie' ? sichten(e) : []; sichtenZeichnen();
  const vorschlag = (!nochmal && e?.dienst) || dienstVorschlag(d) || e?.dienst || '';
  $('f-dienst').innerHTML = '<option value="">– keine Angabe –</option>' + [...new Set([...DIENSTE, vorschlag].filter(Boolean))].map(x=>`<option ${x===vorschlag?'selected':''}>${esc(x)}</option>`).join('');
  dlgSterne = e?.sterne || 0; sterne();
  $('f-notiz').value = e?.notiz || '';
  fensterAuf('schleier');
}
function sichtenZeichnen(){ const l = dlgSichten.filter(x=>dlgNochmal || x!==dlgAlt); $('f-sichten').innerHTML = l.length ? `<label>Schon angeschaut am</label><div class="filter wrapfilter">${l.map(x=>`<button class="chip" type="button" data-sicht="${x}" aria-label="${datumDE(x)} entfernen">${datumDE(x)} ✕</button>`).join('')}</div>` : ''; }
$('f-sichten').addEventListener('click', ev=>{ const b = ev.target.closest('[data-sicht]'); if(b){ dlgSichten = dlgSichten.filter(x=>x!==b.dataset.sicht); sichtenZeichnen(); } });
function sterne(){ $('f-sterne').innerHTML = [1,2,3,4,5].map(i=>`<button type="button" data-s="${i}" class="${i<=dlgSterne?'an':''}" aria-label="${i} Sterne">★</button>`).join(''); }
$('f-sterne').addEventListener('click', ev=>{ const b=ev.target.closest('[data-s]'); if(b){ const s=+b.dataset.s; dlgSterne = dlgSterne===s?0:s; sterne(); } });
$('dlg').addEventListener('submit', async ev=>{
  ev.preventDefault(); if(!dlgTitel) return;
  const d = dlgTitel, e = finde(d), dat = $('f-datum').value, felder = {status:'gesehen', dienst:$('f-dienst').value, sterne:dlgSterne, notiz:$('f-notiz').value.trim()};
  if(d.typ !== 'serie'){
    const vorher = e?.status==='gesehen' ? sichten(e) : [], tag = new Set(dlgNochmal ? dlgSichten : dlgSichten.filter(x=>x!==dlgAlt)); if(dat) tag.add(dat);
    const neu = [...tag].sort(); felder.datum = neu[neu.length-1] || '';
    felder.verlauf = neu.map(x => (e?.verlauf||[]).find(v=>v.d===x) || {d:x, t:Date.now()});
    if(vorher.some(x=>!tag.has(x))) felder.verlaufT = Date.now();
  } else felder.datum = dat;
  dlgTitel = null; speichereEintrag(d, felder); toast('✓ Gespeichert');
  await fensterZu(); if(aktuell) zeichneDetail(aktuell, detailLaedt);
});

/* ---------- Einstellungen ---------- */
$('key-speichern').addEventListener('click', async ()=>{
  const k = $('tmdb-key').value.trim(); const st = $('key-status');
  if(!k){ st.textContent='Bitte zuerst einen Schlüssel einfügen.'; return; }
  const alt = tmdbKey; tmdbKey = k; st.textContent='Wird getestet …';
  try { await tmdb('/configuration'); try{ localStorage.setItem(KEY_SPEICHER,k); }catch(e){} st.textContent='✓ Schlüssel funktioniert und ist gespeichert.'; st.style.color='var(--gruen)'; hinweisSchluessel(); }
  catch(e){ tmdbKey = alt; st.textContent='✗ Der Schlüssel funktioniert nicht. Bitte genau kopieren (ohne Leerzeichen).'; st.style.color='#ff8f9b'; }
});
$('key-loeschen').addEventListener('click', ()=>{ tmdbKey=''; try{localStorage.removeItem(KEY_SPEICHER)}catch(e){} $('tmdb-key').value=''; $('key-status').textContent='Schlüssel entfernt.'; $('key-status').style.color=''; hinweisSchluessel(); });

$('export').addEventListener('click', ()=>{
  const blob = new Blob([JSON.stringify({app:'filmarchiv', version:3, v:3, erstellt:new Date().toISOString(), profile, daten:Object.fromEntries(profile.liste.map(p=>[p.id, zustand(p.id)]))})], {type:'application/json'});
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `filmarchiv-sicherung-${heute()}.json`; document.body.append(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(a.href), 4000); toast('Sicherung heruntergeladen');
});
$('alles-loeschen').addEventListener('click', ev=>{
  const b = ev.currentTarget;
  if(!b.dataset.sicher){ b.dataset.sicher='1'; b.textContent=ghToken?'Wirklich ALLES löschen, auf allen Geräten? Nochmal tippen':'Wirklich ALLES löschen? Nochmal tippen'; setTimeout(()=>{ delete b.dataset.sicher; b.textContent='Alle Einträge löschen'; }, 5000); return; }
  notkopie('Vor „Alles löschen“'); const jetzt = Date.now(); for(const e of liste) geloescht[e.key] = jetzt;
  liste = []; neuIndex(); sichern(); delete b.dataset.sicher; b.textContent='Alle Einträge löschen'; toast('Alle Einträge gelöscht'); zeigeEinst();
});

/* ===================== HILFEN ===================== */
const ROEMISCH = {i:1,ii:2,iii:3,iv:4,v:5,vi:6,vii:7,viii:8,ix:9,x:10};
const zahlAus = s => { s = String(s||'').toLowerCase(); return ROEMISCH[s] || parseInt(s) || null; };
function datumAus(s, tagZuerst){
  s = String(s||'').trim(); let m;
  if((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) return `${m[1]}-${m[2].padStart(2,'0')}-${m[3].padStart(2,'0')}`;
  if((m = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{2,4})$/))){ let y=+m[3]; if(y<100) y += y>=70?1900:2000; return `${y}-${m[2].padStart(2,'0')}-${m[1].padStart(2,'0')}`; }
  if((m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/))){ let y=+m[3]; if(y<100) y += y>=70?1900:2000; const [mo, ta] = tagZuerst ? [m[2], m[1]] : [m[1], m[2]]; return +mo<=12 && +ta<=31 ? `${y}-${mo.padStart(2,'0')}-${ta.padStart(2,'0')}` : ''; }
  const d = new Date(s); return isNaN(d) ? '' : d.toISOString().slice(0,10);
}
// Schreibweise 14/11/26 (Tag zuerst) erkennen: sobald irgendwo die erste Zahl größer als 12 ist
const tagZuerst = werte => werte.some(w => { const m = String(w||'').match(/^\s*(\d{1,2})\/\d{1,2}\/\d{2,4}/); return m && +m[1] > 12; });
// Alle Tage, an denen ein Eintrag angeschaut wurde
function tage(e){
  const t = [];
  if(e.datum) t.push(e.datum);
  if(e.verlauf) for(const v of e.verlauf) if(v.d && !v.k) t.push(v.d);
  if(e.folgen) for(const d of Object.values(e.folgen)) if(d) t.push(d);
  return t;
}
// Zugeordnete Folgen zählen über „folgen“, der Rest über den Verlauf
const folgenZahl = e => e ? Object.keys(e.folgen||{}).length + (e.verlauf||[]).filter(v=>!v.k).length : 0;

/* ===================== NETFLIX-TITEL ZERLEGEN ===================== */
function netflixTeile(titel){
  const t = String(titel||'').trim();
  // "Staffel 2" darf auch ohne Folgenname stehen
  let m = t.match(/^(.+?):\s*(Staffel|Season)\s+(\d+|[IVX]+)\b\s*(?:[:–-]\s*(.*))?$/i);
  if(m) return {serie:true, name:m[1].trim(), staffel:zahlAus(m[3]), folge:(m[4]||'').trim()};
  // "Teil 1" / "Part 2" nur mit Folgenname dahinter (sonst ist es oft ein Film wie „Kill Bill: Vol. 1“)
  m = t.match(/^(.+?):\s*(Teil|Part|Volume|Vol\.|Buch|Book|Collection)\s+(\d+|[IVX]+)\b\s*:\s*(.+)$/i);
  if(m) return {serie:true, name:m[1].trim(), staffel:zahlAus(m[3]), folge:m[4].trim()};
  m = t.match(/^(.+?):\s*(Miniserie|Mini-Serie|Limited Series|Miniseries|Limitierte Serie)\s*(?::\s*(.*))?$/i);
  if(m) return {serie:true, name:m[1].trim(), staffel:1, folge:(m[3]||'').trim()};
  m = t.match(/^(.+?):\s*(?:Folge|Episode|Kapitel|Chapter)\s+(\d+)\s*$/i);
  if(m) return {serie:true, name:m[1].trim(), staffel:null, folge:'Folge '+m[2], nummer:+m[2]};
  const teile = t.split(/:\s+/);
  if(teile.length >= 3 && !/:\s*(Episode|Teil|Part|Kapitel|Chapter)\s+[IVX]+\s*:/.test(t)) return {serie:true, vielleicht:true, name:teile[0].trim(), staffel:null, folge:teile.slice(1).join(': ')};
  return {serie:false, name:t};
}

/* ===================== EINTRÄGE ZUSAMMENFÜHREN ===================== */
function verschmelze(ziel, q){
  const d = [ziel.datum, q.datum].filter(Boolean).sort();
  if(d.length){ ziel.datum = d[d.length-1]; }
  const erst = [ziel.erstmals, q.erstmals, ziel.datum, q.datum].filter(Boolean).sort();
  if(erst.length) ziel.erstmals = erst[0];
  if(q.status==='gesehen' || !ziel.status) ziel.status = q.status==='gesehen' ? 'gesehen' : (ziel.status || q.status);
  if(ziel.status!=='gesehen' && q.status==='merken') ziel.status = 'merken';
  for(const f of ['dienst','notiz','poster','jahr','imdb','laufzeit','imdbWert']) if(!ziel[f] && q[f]) ziel[f] = q[f];
  if(!ziel.genres?.length && q.genres?.length) ziel.genres = q.genres;
  ziel.sterne = Math.max(ziel.sterne||0, q.sterne||0) || ziel.sterne;
  if(q.verlauf?.length){
    const schon = new Set((ziel.verlauf||[]).map(v=>v.d+'|'+(v.n||'')));
    ziel.verlauf = (ziel.verlauf||[]).concat(q.verlauf.filter(v=>!schon.has(v.d+'|'+(v.n||''))));
  }
  if(q.folgen || q.folgenT) Object.assign(ziel, folgenVereinen(ziel, q));
  if(q.alias) ziel.alias = [...new Set([...(ziel.alias||[]), ...q.alias])];
  if(!ziel.importTitel && q.importTitel) ziel.importTitel = q.importTitel;
  if(q.listen?.length) ziel.listen = [...new Set([...(ziel.listen||[]), ...q.listen])];
  ziel.geaendert = Math.max(ziel.geaendert||0, q.geaendert||0);
  return ziel;
}
function entferneSchluessel(key){ geloescht[key] = Date.now(); }

// Einträge ohne Datenbank-Zuordnung: Netflix-Folgen zu einer Serie bündeln, doppelte Filme zusammenlegen
function aufraeumen(){
  const gruppen = new Map(); let geaendertZahl = 0;
  const mehrfach = new Map(); for(const e of liste){ if(e.quelle==='tmdb'||e.quelle==='cine') continue; const p = netflixTeile(e.importTitel||e.titel); if(p.vielleicht) mehrfach.set(norm(p.name), (mehrfach.get(norm(p.name))||0)+1); }
  for(const e of liste){
    if(e.quelle==='tmdb' || e.quelle==='cine') continue;
    let p = netflixTeile(e.importTitel || e.titel); if(p.vielleicht && e.typ!=='serie' && mehrfach.get(norm(p.name)) < 2) p = {serie:false, name:e.titel};
    const serie = p.serie || e.typ==='serie';
    const name = p.serie ? p.name : (e.titel||'');
    if(!name) continue;
    const gk = (serie?'serie':'film') + ':' + norm(name);
    if(!gruppen.has(gk)) gruppen.set(gk, []);
    gruppen.get(gk).push({e, p, name, serie});
  }
  const weg = new Set(), neu = [];
  for(const [gk, mitglieder] of gruppen){
    const brauchtUmbau = mitglieder.length > 1 || mitglieder.some(m=>m.p.serie) || mitglieder[0].e.key !== 'import:'+gk;
    if(!brauchtUmbau) continue;
    const {name, serie} = mitglieder[0];
    const ziel = {key:'import:'+gk, quelle:'import', geaendert:Date.now(), alias:mitglieder.length<20 ? mitglieder.map(m=>m.e.key).filter(k=>k!=='import:'+gk) : [], typ: serie?'serie':'film', titel:name, status:'', verlauf:[], hinzu:new Date().toISOString()};
    const dienste = {};
    for(const {e, p} of mitglieder){
      if(e.dienst) dienste[e.dienst] = (dienste[e.dienst]||0)+1;
      const eintrag = {...e};
      if(e.datum && !e.verlauf?.length) eintrag.verlauf = [{d:e.datum, n: serie ? (p.folge||'') : '', s: serie ? (p.staffel||null) : null}];
      delete eintrag.dienst;
      verschmelze(ziel, eintrag);
      weg.add(e);
      if(e.key !== ziel.key) entferneSchluessel(e.key);
    }
    ziel.dienst = Object.keys(dienste).sort((a,b)=>dienste[b]-dienste[a])[0] || '';
    if(!ziel.status) ziel.status = 'gesehen';
    delete geloescht[ziel.key];
    neu.push(ziel); geaendertZahl += mitglieder.length;
  }
  if(!weg.size) return 0;
  liste = liste.filter(e=>!weg.has(e));
  // gleiche Gruppe schon vorhanden? → zusammenführen
  for(const z of neu){ const alt = liste.find(e=>e.key===z.key); if(alt) verschmelze(alt, z); else liste.push(z); }
  neuIndex(); sichern();
  return geaendertZahl;
}

/* ===================== IMPORT ===================== */
function csvLesen(roh){
  roh = roh.replace(/^﻿/, '');
  const ersteZeile = roh.split(/\r?\n/)[0] || '';
  const trenner = (ersteZeile.match(/;/g)||[]).length > (ersteZeile.match(/,/g)||[]).length ? ';' : ',';
  const zeilen = []; let feld = '', zeile = [], inAnf = false;
  for(let i=0;i<roh.length;i++){
    const c = roh[i];
    if(inAnf){ if(c==='"'){ if(roh[i+1]==='"'){ feld+='"'; i++; } else inAnf=false; } else feld+=c; }
    else if(c==='"') inAnf = true;
    else if(c===trenner){ zeile.push(feld); feld=''; }
    else if(c==='\n' || c==='\r'){ if(c==='\r' && roh[i+1]==='\n') i++; zeile.push(feld); if(zeile.some(x=>x.trim())) zeilen.push(zeile); feld=''; zeile=[]; }
    else feld += c;
  }
  zeile.push(feld); if(zeile.some(x=>x.trim())) zeilen.push(zeile);
  return zeilen;
}
function spalte(kopf, namen){ for(const n of namen){ const i = kopf.indexOf(n); if(i>=0) return i; } return -1; }

// Rohdaten (einheitlich) → Einträge
function rohZuEintrag(r, dienstStd){
  const typ = r.typ==='serie' ? 'serie' : 'film';
  let key, quelle = 'import', id;
  if(r.tmdb){ key = `tmdb:${typ==='serie'?'tv':'movie'}:${r.tmdb}`; quelle = 'tmdb'; id = +r.tmdb; }
  else if(r.imdb){ key = `imdb:${r.imdb}`; quelle = 'import'; }
  else key = `import:${typ}:${norm(r.titel)}`;
  const e = {key, quelle, id, imdb:r.imdb||'', typ, titel:r.titel, importTitel:r.importTitel||'', jahr: r.jahr?String(r.jahr):'', status: r.merken ? 'merken' : 'gesehen',
    datum: r.merken ? '' : (r.datum||''), dienst: r.merken ? '' : (r.dienst||dienstStd||''), sterne: r.sterne||0, verlauf: r.verlauf||[], hinzu:new Date().toISOString(), geaendert:Date.now()};
  if(r.folgen) e.folgen = r.folgen;
  return e;
}
function einfuegen(roh, dienstStd){
  let neu = 0, zusammen = 0;
  const nachTitel = new Map(); for(const e of liste){ if(e.importTitel) for(const y of (e.bestaetigt ? ['film','serie'] : [e.typ])) nachTitel.set(y+':'+norm(e.importTitel), e); } for(const e of liste) nachTitel.set(e.typ+':'+norm(e.titel), e);
  for(const r of roh){
    if(!r.titel) continue;
    const e = rohZuEintrag(r, dienstStd);
    let alt = index.get(e.key) || (e.imdb && index.get('imdb:'+e.imdb)) || nachTitel.get(e.typ+':'+norm(e.titel));
    if(alt && e.jahr && alt.jahr && !(alt.key===e.key) && Math.abs(e.jahr-alt.jahr) > 1) alt = null; // gleicher Name, anderer Film
    if(alt){ verschmelze(alt, e); alt.geaendert = Date.now(); zusammen++; }
    else { liste.push(e); index.set(e.key, e); if(e.imdb) index.set('imdb:'+e.imdb, e); nachTitel.set(e.typ+':'+norm(e.titel), e); delete geloescht[e.key]; neu++; }
  }
  neuIndex(); sichern();
  return {neu, zusammen};
}

function netflixRoh(zeilen){
  const kopf = zeilen[0].map(s=>s.toLowerCase().trim());
  const ti = spalte(kopf, ['title','titel']), di = spalte(kopf, ['date','datum']);
  const tz = tagZuerst(zeilen.slice(1).map(z=>z[di])), gruppen = new Map(), teile = new Map();
  const reihen = zeilen.slice(1).map(z=>({titel:(z[ti]||'').trim(), datum:datumAus(z[di], tz)})).filter(r=>r.titel).map(r=>({...r, p:netflixTeile(r.titel)}));
  // „A: B: C“ ist nur dann eine Serie, wenn es davon mehrere Folgen gibt (oder die Serie schon in der Liste ist)
  for(const r of reihen) if(r.p.serie){ const k = norm(r.p.name); if(!teile.has(k)) teile.set(k, new Set()); teile.get(k).add(r.p.folge + (r.p.vielleicht?'':'!sicher')); }
  const serien = new Set(liste.filter(e=>e.typ==='serie').flatMap(e=>[norm(e.titel), norm(e.importTitel||'')]));
  for(const r of reihen){
    let p = r.p; if(p.vielleicht && teile.get(norm(p.name)).size < 2 && !serien.has(norm(p.name))) p = {serie:false, name:r.titel};
    const gk = (p.serie?'serie':'film')+':'+norm(p.name);
    if(!gruppen.has(gk)) gruppen.set(gk, {typ:p.serie?'serie':'film', titel:p.name, importTitel:p.name, verlauf:[], datum:''});
    const g = gruppen.get(gk);
    g.verlauf.push({d:r.datum, n:p.serie?(p.folge||''):'', s:p.serie?(p.staffel||null):null});
    if(r.datum > g.datum) g.datum = r.datum;
  }
  return [...gruppen.values()];
}

function csvAllgemeinRoh(zeilen){
  const kopf = zeilen[0].map(s=>s.toLowerCase().trim().replace(/\s+/g,'_'));
  const ti = spalte(kopf, ['title','titel','name','show','movie','film']);
  const di = spalte(kopf, ['watcheddate','watched_date','watched_at','last_watched_at','last_watched','date','datum','gesehen_am']);
  const ty = spalte(kopf, ['type','typ','kind','media_type']);
  const ji = spalte(kopf, ['year','jahr']);
  const im = spalte(kopf, ['imdb','imdb_id','imdbid']);
  const tm = spalte(kopf, ['tmdb','tmdb_id','tmdbid']);
  const ra = spalte(kopf, ['rating','bewertung','user_rating']);
  const wl = spalte(kopf, ['watchlist','status','list']);
  if(ti < 0) throw new Error('Keine Spalte für den Titel gefunden.');
  const tz = tagZuerst(zeilen.slice(1).map(z=>z[di]));
  return zeilen.slice(1).map(z=>{
    const typRoh = (z[ty]||'').toLowerCase();
    const status = (z[wl]||'').toLowerCase();
    const r = Number(String(z[ra]||'').replace(',','.'));
    return { titel:(z[ti]||'').trim(), datum:datumAus(z[di], tz), typ: /tv|show|serie|series|anime/.test(typRoh)?'serie':'film', jahr:(z[ji]||'').match(/\d{4}/)?.[0]||'',
      imdb: (z[im]||'').match(/tt\d+/)?.[0]||'', tmdb: (z[tm]||'').match(/^\d+$/)?.[0]||'', sterne: r ? Math.max(1, Math.min(5, Math.round(r>5 ? r/2 : r))) : 0,
      merken: /plan|watchlist|merk|want/.test(status) };
  });
}

function traktRoh(daten){
  const out = new Map();
  const add = (art, obj, extra) => {
    if(!obj) return;
    const ids = obj.ids||{};
    const k = (art==='serie'?'s':'m') + (ids.tmdb || ids.imdb || ids.trakt || norm(obj.title));
    if(!out.has(k)) out.set(k, {typ:art, titel:obj.title, jahr:obj.year, tmdb:ids.tmdb, imdb:ids.imdb, verlauf:[], folgen:{}, datum:'', sterne:0, merken:false});
    const r = out.get(k);
    if(extra.datum){ if(extra.datum > r.datum) r.datum = extra.datum; if(art==='film') r.verlauf.push({d:extra.datum}); }
    if(extra.folge) r.folgen[extra.folge] = extra.datum || r.folgen[extra.folge] || '';
    if(extra.sterne) r.sterne = extra.sterne;
    if(extra.merken && !r.datum) r.merken = true;
    if(r.datum) r.merken = false;
  };
  for(const x of daten){
    if(!x || typeof x!=='object') continue;
    const datum = datumAus(x.watched_at || x.last_watched_at || x.rated_at || '');
    const sterne = x.rating ? Math.max(1, Math.round(x.rating/2)) : 0;
    const merken = !!x.listed_at && !x.watched_at && !x.last_watched_at;
    if(x.movie) add('film', x.movie, {datum, sterne, merken});
    else if(x.show){
      if(x.episode) add('serie', x.show, {datum, folge:`${x.episode.season}x${x.episode.number}`});
      else if(Array.isArray(x.seasons)){
        for(const s of x.seasons) for(const ep of (s.episodes||[])) add('serie', x.show, {datum: datumAus(ep.last_watched_at||x.last_watched_at||''), folge:`${s.number}x${ep.number}`});
        if(!x.seasons.length) add('serie', x.show, {datum, sterne, merken});
      }
      else add('serie', x.show, {datum, sterne, merken});
    }
  }
  return [...out.values()].map(r=>{ if(!Object.keys(r.folgen).length) delete r.folgen; return r; });
}

function profileWieder(f){ if(!f?.liste) return; for(const p of f.liste) if(!profile.liste.some(x=>x.id===p.id)){ profile.liste.push({...p, t:Date.now()}); delete profile.weg[p.id]; } ablegen('filmarchiv-profile', profile); profilKnopf(); }
async function importiereDatei(f){
  const text = await f.text();
  const name = f.name.toLowerCase();
  if(name.endsWith('.json') || /^\s*[\[{]/.test(text)){
    const d = JSON.parse(text);
    if(d && d.app==='filmarchiv' || (Array.isArray(d) && d[0]?.key && d[0]?.titel)){
      notkopie('Vor dem Einlesen einer Sicherung');
      if(d.daten){ // Sicherung mit allen Profilen
        profileWieder(d.profile); let n = 0, z = 0;
        for(const [pid, x] of Object.entries(d.daten)){
          if(pid === profilId){ const r = zurueckholen(x.eintraege, x.einstellungen); n += r.n; z += r.z; continue; }
          if(!profile.liste.some(p=>p.id===pid)) continue;
          const jetzt = Date.now(), r = vereine(zustand(pid), {eintraege:(x.eintraege||[]).map(e=>({...e, geaendert:jetzt})), geloescht:{}, einstellungen:{...x.einstellungen, listen:(x.einstellungen?.listen||[]).map(l=>({...l, t:jetzt}))}});
          zustandSetzen(pid, r); n += (x.eintraege||[]).length;
        }
        syncBald(); return `Filmarchiv-Sicherung: ${zahlFmt(n)} übernommen, ${zahlFmt(z)} zusammengeführt`;
      }
      const r = zurueckholen(Array.isArray(d) ? d : (d.eintraege||[]), d.einstellungen);
      return `Filmarchiv-Sicherung: ${zahlFmt(r.n)} neu, ${zahlFmt(r.z)} zusammengeführt`;
    }
    const arr = Array.isArray(d) ? d : (d.history || d.watched || d.items || []);
    if(arr.length && (arr[0].movie || arr[0].show)){
      const r = einfuegen(traktRoh(arr));
      return `Trakt: ${r.neu} neu, ${r.zusammen} zusammengeführt`;
    }
    throw new Error('Unbekanntes JSON-Format');
  }
  const zeilen = csvLesen(text);
  if(zeilen.length < 2) throw new Error('Die Datei ist leer.');
  const kopf = zeilen[0].map(s=>s.toLowerCase().trim());
  const istNetflix = (kopf.includes('title') || kopf.includes('titel')) && (kopf.includes('date') || kopf.includes('datum')) && kopf.length <= 3;
  if(istNetflix){
    const roh = netflixRoh(zeilen);
    const r = einfuegen(roh, 'Netflix');
    return `Netflix: ${zeilen.length-1} Zeilen → ${roh.length} Titel (${r.neu} neu, ${r.zusammen} zusammengeführt)`;
  }
  const r = einfuegen(csvAllgemeinRoh(zeilen));
  return `CSV: ${r.neu} neu, ${r.zusammen} zusammengeführt`;
}

$('import').addEventListener('click', ()=>$('import-datei').click());
$('import-datei').addEventListener('change', async ev=>{
  const dateien = [...ev.target.files]; ev.target.value=''; if(!dateien.length) return;
  const st = $('import-status'); st.style.color=''; st.textContent = 'Wird eingelesen …';
  const meldungen = [];
  for(const f of dateien){
    try { meldungen.push('✓ ' + f.name + ': ' + await importiereDatei(f)); }
    catch(e){ meldungen.push('✗ ' + f.name + ': ' + (e.message || 'konnte nicht gelesen werden')); }
  }
  const umgebaut = aufraeumen();
  st.innerHTML = meldungen.map(esc).join('<br>') + (umgebaut ? `<br>Serienfolgen gebündelt.` : '') + (tmdbKey ? '<br>Plakate und Infos werden jetzt im Hintergrund ergänzt …' : '');
  toast('Import fertig');
  if(tmdbKey) vervollstaendigen();
});

/* ===================== VERVOLLSTÄNDIGEN ===================== */
let vervollstLaeuft = false, vervollstStopp = false, vervollstStand = {fertig:0, gesamt:0};
const brauchtZuordnung = e => e.quelle!=='tmdb' && !e.nichtGefunden && (e.status==='gesehen' || e.status==='merken' || e.status==='liste');
const brauchtInfos = e => e.quelle==='tmdb' && !e.angereichert;
function offenZahl(){ let n = 0; for(const e of liste) if(brauchtZuordnung(e) || brauchtInfos(e)) n++; return n; }

// Wie ähnlich sind zwei Titel? 1 = gleich, 0 = nichts gemeinsam. Unterschiedliche Nummern (Teil 1/2) zählen als verschieden.
const ZAHLWORT = {one:1,two:2,three:3,four:4,five:5,eins:1,zwei:2,drei:3,vier:4,funf:5,ii:2,iii:3,iv:4,vi:6,vii:7,viii:8,ix:9};
function kern(s){ return norm(s).split(' ').filter(w=>!/^(der|die|das|the|a|an|ein|eine|und|and|of|von|le|la|teil|part|vol|volume|kapitel|chapter)$/.test(w)).map(w=>String(ZAHLWORT[w]||w)); }
function aehnlich(a, b){
  if(!a || !b) return 0; if(norm(a) === norm(b)) return 1;
  const x = kern(a), y = kern(b); if(!x.length || !y.length) return 0; if(x.join(' ') === y.join(' ')) return .97;
  const z = l => l.filter(w=>/^\d+$/.test(w)).sort().join(), k = x.length < y.length ? x : y, g = k === x ? y : x;
  const gem = k.filter(w=>g.includes(w)).length; let p = 2*gem/(x.length+y.length);
  if(k.length >= 2 && k.every((w,i)=>g[i]===w)) p = Math.max(p, .8); // Untertitel fehlt nur
  return z(x) !== z(y) ? Math.min(p, .4) : p;
}
const namenVon = r => [r.title, r.name, r.original_title, r.original_name].filter(Boolean);
function besterTreffer(ergebnisse, titel, jahr){
  const l = (ergebnisse||[]).map(r => { const s = Math.max(0, ...namenVon(r).map(n=>aehnlich(n, titel))), j = +(r.release_date||r.first_air_date||'').slice(0,4);
    return {r, s, p: s*100 + (jahr && j ? (Math.abs(j-jahr) <= 1 ? 30 : -40) : 0) + Math.min(30, Math.log10((r.vote_count||0)+1)*10)}; }).sort((a,b)=>b.p-a.p);
  if(!l.length) return null;
  const e = l[0], gleichnamig = l.filter(x=>x.s >= .97);
  e.mehrdeutig = !jahr && e.s >= .97 && gleichnamig.length > 1 && gleichnamig.some(x=>x!==e && (x.r.vote_count||0) >= Math.max(20, (e.r.vote_count||0)*.3));
  return e;
}
const SICHER = .6;
async function sucheTitel(typ, titel, jahr){
  const p = {query:titel, include_adult:'false'}; if(jahr) p[typ==='tv'?'first_air_date_year':'year'] = jahr;
  let d = await tmdb(`/search/${typ}`, p); if(!d.results?.length && jahr) d = await tmdb(`/search/${typ}`, {query:titel, include_adult:'false'});
  const b = besterTreffer(d.results, titel, jahr); return b && {...b, typ};
}
async function zuordnen(e){
  let b = null, typ = e.typ==='serie' ? 'tv' : 'movie'; const titel = e.importTitel || e.titel;
  if(e.imdb){ const f = await tmdb('/find/'+e.imdb, {external_source:'imdb_id'});
    if(f.movie_results?.length) b = {r:f.movie_results[0], s:1, typ:'movie'}; else if(f.tv_results?.length) b = {r:f.tv_results[0], s:1, typ:'tv'}; }
  if(!b){
    b = await sucheTitel(typ, titel, e.jahr);
    if(!b || b.s < .97){ const c = await sucheTitel(typ==='tv'?'movie':'tv', titel, e.jahr); if(c && c.s >= SICHER && (!b || c.s > b.s + .05)) b = c; }
    // „Serie: Untertitel: Folge“ mit nur einer gesehenen Folge
    if((!b || b.s < SICHER) && typ==='movie'){ const t = netflixTeile(titel); if(t.vielleicht){ const c = await sucheTitel('tv', t.name); if(c && c.s >= .97) b = c; } }
    // Titel heißt in der Datenbank anders? Andere Namen des besten Treffers prüfen
    if(b && b.s < SICHER){ const x = await tmdb(`/${b.typ}/${b.r.id}`, {append_to_response:'alternative_titles,translations'});
      const n = [...(x.alternative_titles?.titles||x.alternative_titles?.results||[]).map(y=>y.title), ...(x.translations?.translations||[]).map(y=>y.data?.title||y.data?.name)]; b.s = Math.max(b.s, ...n.filter(Boolean).map(y=>aehnlich(y, titel))); if(b.s < .9) b = null; else e.bestaetigt = true; }
  }
  if(!b){ e.nichtGefunden = true; return e; }
  const r = b.r; typ = b.typ;
  const neuKey = `tmdb:${typ}:${r.id}`, alterKey = e.key, jetzt = Date.now();
  const daten = {quelle:'tmdb', id:r.id, typ: typ==='tv'?'serie':'film', poster: r.poster_path ? IMG+'w342'+r.poster_path : (e.poster||''), jahr: jahr(r.release_date||r.first_air_date) || e.jahr};
  if(!e.importTitel && alterKey.startsWith('import:')) e.importTitel = e.titel;
  delete e.nichtGefunden; let ziel = e; const vorhanden = index.get(neuKey);
  if(vorhanden && vorhanden !== e){
    verschmelze(vorhanden, {...e, ...daten}); ziel = vorhanden; liste = liste.filter(x=>x!==e);
  } else {
    if(geloescht[neuKey]){ delete geloescht[neuKey]; e.geaendert = jetzt; }
    Object.assign(e, daten, {key:neuKey, titel: r.title || r.name || e.titel, infoT:jetzt});
    if(b.mehrdeutig) e.mehrdeutig = true; else delete e.mehrdeutig;
  }
  if(alterKey !== neuKey){ entferneSchluessel(alterKey); ziel.alias = [...new Set([...(ziel.alias||[]), alterKey])]; }
  neuIndex(); return ziel;
}

const staffelCache = new Map();
async function staffelLaden(id, s){
  const k = id+':'+s;
  if(!staffelCache.has(k)) staffelCache.set(k, tmdb(`/tv/${id}/season/${s}`).then(d=>(d.episodes||[]).map(ep=>({e:ep.episode_number, name:ep.name||'', datum:ep.air_date||'', laufzeit:ep.runtime||null}))).catch(err=>{ staffelCache.delete(k); throw err; }));
  return staffelCache.get(k);
}

// Netflix-Folgennamen den echten Staffeln/Folgen zuordnen
async function folgenZuordnen(e){
  const offen = (e.verlauf||[]).filter(v=>!v.k && (v.n || v.s));
  if(!offen.length || !e.staffelInfo?.length) return;
  const staffeln = new Set(offen.map(v=>v.s).filter(Boolean));
  const ohneStaffel = offen.some(v=>!v.s);
  const zuLaden = ohneStaffel ? e.staffelInfo.map(s=>s.n).slice(0, 12) : [...staffeln].filter(s=>e.staffelInfo.some(x=>x.n===s));
  const namen = new Map(); // "s|name" und "name" → "SxE"
  for(const s of zuLaden){
    try {
      const folgen = await staffelLaden(e.id, s);
      for(const f of folgen){ const k = `${s}x${f.e}`; const n = norm(f.name); if(n){ namen.set(s+'|'+n, k); if(!namen.has(n)) namen.set(n, k); } namen.set(s+'|folge '+f.e, k); namen.set(s+'|episode '+f.e, k); namen.set(s+'|kapitel '+f.e, k); }
    } catch(err){}
  }
  e.folgen = e.folgen || {};
  for(const v of offen){
    const n = norm(v.n);
    let k = (v.s && namen.get(v.s+'|'+n)) || namen.get(n);
    if(!k && v.s && /^\d+$/.test(n)) k = `${v.s}x${n}`;
    if(!k && v.s){ const m = n.match(/(?:folge|episode|kapitel|chapter)\s*(\d+)/); if(m) k = `${v.s}x${m[1]}`; }
    if(k){ v.k = k; if(e.folgenT?.[k] && !(k in e.folgen)) continue; if(!e.folgen[k] || (v.d && v.d < e.folgen[k])) e.folgen[k] = v.d || e.folgen[k] || ''; }
  }
}

async function anreichern(e){
  const typ = e.typ==='serie' ? 'tv' : 'movie';
  const d = await tmdb(`/${typ}/${e.id}`, {append_to_response:'external_ids,credits'});
  e.laufzeit = (typ==='movie' ? d.runtime : ((d.episode_run_time||[])[0] || d.last_episode_to_air?.runtime)) || e.laufzeit || null;
  e.genres = (d.genres||[]).map(g=>g.name);
  e.imdb = e.imdb || d.external_ids?.imdb_id || d.imdb_id || '';
  if(d.poster_path) e.poster = IMG+'w342'+d.poster_path;
  if(typ==='tv'){
    e.staffelInfo = (d.seasons||[]).filter(s=>s.season_number>0 && s.episode_count>0).map(s=>({n:s.season_number, anzahl:s.episode_count, name:s.name}));
    e.letzteFolge = folgeKurz(d.last_episode_to_air); e.naechsteFolge = folgeKurz(d.next_episode_to_air); e.serienStatus = d.status;
    await folgenZuordnen(e);
  }
  if(e.imdb){ try { const c = await cine(`/meta/${typ==='tv'?'series':'movie'}/${e.imdb}.json`); const w = Number(c.meta?.imdbRating); if(w) e.imdbWert = w; } catch(err){} }
  e.angereichert = e.infoT = Date.now();
  offSpeichern({...e, beschreibung:d.overview||'', slogan:d.tagline||'', original:d.original_title||d.original_name||'', tmdbWert:d.vote_average, status:d.status, folgen:d.number_of_episodes, staffeln:d.number_of_seasons, regieLabel:typ==='tv'?'Erfunden von':'Regie', regie:typ==='tv'?(d.created_by||[]).map(p=>p.name):(d.credits?.crew||[]).filter(p=>p.job==='Director').map(p=>p.name), besetzung:(d.credits?.cast||[]).slice(0,10).map(p=>({id:p.id, name:p.name, rolle:p.character, bild:p.profile_path?IMG+'w185'+p.profile_path:''}))});
  if(e.imdb && index.has('imdb:'+e.imdb) && index.get('imdb:'+e.imdb)!==e){ // doppelt über IMDb
    const anderer = index.get('imdb:'+e.imdb); verschmelze(e, anderer); liste = liste.filter(x=>x!==anderer); entferneSchluessel(anderer.key);
  }
  neuIndex();
}

function vervollstAnzeigen(){
  const st = $('vervollst-status'); if(!st) return;
  const offen = offenZahl();
  if(!tmdbKey){ st.textContent = 'Braucht den TMDB-Schlüssel (oben).'; return; }
  if(vervollstLaeuft){ const p = vervollstStand.gesamt ? Math.round(vervollstStand.fertig/vervollstStand.gesamt*100) : 0; st.innerHTML = `<div class="balken"><i style="width:${p}%"></i></div>Läuft: ${vervollstStand.fertig} von ${vervollstStand.gesamt} Titeln (${p} %) – du kannst die App weiter benutzen.`; $('vervollst-start').textContent = '⏸ Anhalten'; return; }
  $('vervollst-start').textContent = '🔧 Jetzt vervollständigen';
  const nicht = liste.filter(e=>e.nichtGefunden).length;
  st.textContent = offen ? `${offen} Titel ohne vollständige Infos.` : `✓ Alle Titel sind vollständig.${nicht ? ` (${nicht} nicht gefunden – siehe „Zuordnungen prüfen“.)` : ''}`;
}
async function vervollstaendigen(){
  if(vervollstLaeuft || !tmdbKey) return;
  const aufgaben = liste.filter(e=>brauchtZuordnung(e) || brauchtInfos(e)).sort((a,b)=>(b.datum||'').localeCompare(a.datum||''));
  if(!aufgaben.length){ toast('Alles ist schon vollständig'); vervollstAnzeigen(); return; }
  vervollstLaeuft = true; vervollstStopp = false; vervollstStand = {fertig:0, gesamt:aufgaben.length};
  vervollstAnzeigen(); bannerZeigen();
  let i = 0, seitSpeichern = 0, ok = 0, fehler = 0, inFolge = 0, grund = '';
  const arbeiter = async () => {
    while(i < aufgaben.length && !vervollstStopp){
      let e = aufgaben[i++];
      if(liste.includes(e)) try {
        if(brauchtZuordnung(e)) e = await zuordnen(e);
        if(liste.includes(e) && brauchtInfos(e)) await anreichern(e);
        ok++; inFolge = 0;
      } catch(err){ fehler++; inFolge++;
        if(String(err.message).includes('401')){ vervollstStopp = true; grund = 'TMDB-Schlüssel ungültig'; }
        else if(inFolge >= 8 || !navigator.onLine){ vervollstStopp = true; grund = 'Keine Verbindung'; } }
      vervollstStand.fertig++;
      if(++seitSpeichern >= 25){ seitSpeichern = 0; sichern(true); }
    }
  };
  await Promise.all([arbeiter(), arbeiter(), arbeiter(), arbeiter()]);
  vervollstLaeuft = false; sichern(); vervollstAnzeigen(); bannerZeigen(); pruefAnzeigen(); offAnzeigen();
  toast(grund ? `✗ ${grund}: ${zahlFmt(ok)} von ${zahlFmt(aufgaben.length)} fertig` : fehler ? `${zahlFmt(ok)} fertig, ${zahlFmt(fehler)} haben nicht geklappt – bitte nochmal starten` : vervollstStopp ? `Angehalten: ${zahlFmt(ok)} fertig` : `✓ ${zahlFmt(ok)} Titel vervollständigt`);
  if(!$('detail').classList.contains('an')) ansichtNeu();
}
$('vervollst-start').addEventListener('click', ()=>{ if(vervollstLaeuft){ vervollstStopp = true; } else vervollstaendigen(); });
setInterval(()=>{ if(!vervollstLaeuft) return; if(aktuelleSeite==='einst') vervollstAnzeigen(); if(aktuelleSeite==='gesehen') bannerZeigen(); }, 1200);

/* Einträge ohne Datenbank-Bezug beim Öffnen auflösen */
async function aufloesen(t){
  const e = finde(t), q = e || t;
  if(tmdbKey && e){ const z = await zuordnen(e); sichern(true); if(z.quelle==='tmdb') return {...z}; throw new Error('UNKLAR'); }
  if(q.imdb) return {...q, quelle:'cine', id:q.imdb};
  const r = await suchen(q.titel), treffer = r.titel.find(x=>aehnlich(x.titel, q.titel) >= SICHER && x.typ===q.typ) || r.titel.find(x=>aehnlich(x.titel, q.titel) >= SICHER);
  if(!treffer) throw new Error('nicht gefunden');
  return {...treffer, key:q.key};
}

/* ===================== SERIENFORTSCHRITT ===================== */
function ausgestrahlt(info, letzte){
  return (info||[]).map(st => {
    let aus = st.anzahl;
    if(letzte){ if(st.n > letzte.s) aus = 0; else if(st.n === letzte.s) aus = Math.min(st.anzahl, letzte.e); }
    return {n:st.n, anzahl:st.anzahl, aus, name:st.name};
  });
}
const teilKey = k => k.split('x').map(Number);
function naechsteUngesehen(e, d){
  const info = d?.staffelInfo || e?.staffelInfo; if(!info?.length) return null;
  const letzte = d && d.letzteFolge !== undefined ? d.letzteFolge : e?.letzteFolge;
  const g = e?.folgen || {};
  let maxS = 0, maxE = 0;
  for(const k of Object.keys(g)){ const [s, ep] = teilKey(k); if(s > maxS || (s === maxS && ep > maxE)){ maxS = s; maxE = ep; } }
  for(const st of ausgestrahlt(info, letzte)){
    for(let ep = 1; ep <= st.aus; ep++){
      if(st.n < maxS || (st.n === maxS && ep <= maxE)) continue;
      if(!(`${st.n}x${ep}` in g)) return {s:st.n, e:ep};
    }
  }
  // nichts Neueres offen → älteste ausgelassene Folge vorschlagen
  for(const st of ausgestrahlt(info, letzte)) for(let ep = 1; ep <= st.aus; ep++) if(!(`${st.n}x${ep}` in g)) return {s:st.n, e:ep, luecke:true};
  return null;
}
function fortschrittZahlen(e, d){
  const info = ausgestrahlt(d?.staffelInfo || e?.staffelInfo, d && d.letzteFolge !== undefined ? d.letzteFolge : e?.letzteFolge);
  const gesamt = info.reduce((a,s)=>a+s.aus, 0);
  const g = e?.folgen || {};
  const gesehen = Object.keys(g).filter(k=>{ const [s,ep] = teilKey(k); const st = info.find(x=>x.n===s); return st && ep <= st.aus; }).length;
  return {info, gesamt, gesehen, pct: gesamt ? Math.round(gesehen/gesamt*100) : 0};
}
function fortschrittHTML(d){
  const e = finde(d);
  const {info, gesamt, gesehen, pct} = fortschrittZahlen(e, d);
  const g = e?.folgen || {};
  const nx = naechsteUngesehen(e, d);
  let html = `<h4>📺 Fortschritt</h4><div class="balken"><i style="width:${pct}%"></i></div><div class="quelle" style="margin-top:4px">${gesehen} von ${gesamt} Folgen gesehen (${pct} %)</div>`;
  if(nx) html += `<div class="naechste"><div><small>${nx.luecke ? 'Ausgelassene Folge' : 'Nächste Folge'}</small><b>Staffel ${nx.s} · Folge ${nx.e}</b><span class="nxname" data-nx="${nx.s}x${nx.e}"></span></div><button class="btn klein" type="button" data-folge-an="${nx.s}x${nx.e}">✓ Gesehen</button></div>`;
  else if(gesamt && gesehen >= gesamt) html += `<div class="naechste fertig"><b>✓ Alle ausgestrahlten Folgen gesehen</b></div>`;
  if(d.naechsteFolge?.datum) html += `<div class="quelle">📅 Neue Folge (S${d.naechsteFolge.s} · F${d.naechsteFolge.e}) am ${esc(datumDE(d.naechsteFolge.datum))}</div>`;
  const ohne = (e?.verlauf||[]).filter(v=>!v.k).length;
  if(ohne) html += `<div class="quelle">${ohne} importierte Folge${ohne>1?'n':''} ohne Zuordnung (aus dem Netflix-Verlauf).</div>`;
  html += info.map(st => {
    const z = Object.keys(g).filter(k=>teilKey(k)[0]===st.n).length;
    return `<details class="staffel" data-staffel="${st.n}"><summary><span>${esc(st.name || 'Staffel '+st.n)}</span><span class="sz ${st.aus && z>=st.aus ? 'voll' : ''}">${z}/${st.aus}${st.aus<st.anzahl ? ` <small>(+${st.anzahl-st.aus} bald)</small>` : ''}</span></summary><div class="folgen" data-folgen="${st.n}">Lädt …</div></details>`;
  }).join('');
  return html;
}
// Ohne Internet: Folgen ohne Namen aus der bekannten Anzahl bilden
async function staffelOderErsatz(d, s){
  try { return await staffelLaden(d.id, s); } catch(err){ const st = ausgestrahlt(d.staffelInfo, d.letzteFolge).find(x=>x.n===s); if(!st) throw err; return Array.from({length:st.aus}, (_, i)=>({e:i+1, name:'', datum:'', laufzeit:null})); }
}
async function staffelZeichnen(d, s){
  const box = document.querySelector(`[data-folgen="${s}"]`); if(!box) return;
  try {
    const folgen = await staffelOderErsatz(d, s);
    const e = finde(d), g = e?.folgen || {}, h = heute();
    box.innerHTML = `<div class="knoepfe" style="margin:6px 0"><button class="btn zwei klein" type="button" data-staffel-alle="${s}">✓ Ganze Staffel</button><button class="btn zwei klein" type="button" data-staffel-leer="${s}">Zurücksetzen</button></div>` +
      folgen.map(f => {
        const k = `${s}x${f.e}`, an = !!(k in g), zukunft = f.datum && f.datum > h;
        return `<div class="folge ${an?'an':''} ${zukunft?'zukunft':''}"><button class="haken" type="button" data-folge="${k}" ${zukunft?'disabled':''} aria-label="Folge ${f.e} gesehen">${an?'✓':''}</button><div class="fm"><b>${f.e}. ${esc(f.name||'Folge '+f.e)}</b><small>${f.datum ? (zukunft ? 'Kommt am ' : 'Ausgestrahlt ') + esc(datumDE(f.datum)) : ''}${an && g[k] ? ' · gesehen ' + esc(datumDE(g[k])) : ''}${f.laufzeit ? ' · ' + f.laufzeit + ' Min.' : ''}</small></div>${zukunft ? '' : `<button class="bis" type="button" data-bis="${k}">bis hier</button>`}</div>`;
      }).join('');
  } catch(err){ box.textContent = 'Folgen konnten nicht geladen werden.'; }
}
async function naechsteNameZeigen(d){
  const el = document.querySelector('.nxname'); if(!el) return;
  const [s, ep] = teilKey(el.dataset.nx);
  try { const f = (await staffelLaden(d.id, s)).find(x=>x.e===ep); if(f?.name) el.textContent = f.name; } catch(err){}
}
function dienstVorschlag(d){
  const fl = d?.anbieter?.flatrate || [];
  const best = fl.find(p=>aboIds().includes(String(p.provider_id))) || fl[0];
  if(!best) return '';
  const p = best.provider_name.toLowerCase();
  return DIENSTE.find(x => p.includes(x.toLowerCase().split(' ')[0].replace('+',''))) || '';
}
function folgenSetzen(d, keys, an, datum=heute()){
  const e = finde(d), jetzt = Date.now(), folgen = {...(e?.folgen||{})}, folgenT = {...(e?.folgenT||{})};
  for(const k of keys){ if(an){ if(!folgen[k]) folgen[k] = datum; } else delete folgen[k]; folgenT[k] = jetzt; }
  const felder = {folgen, folgenT};
  if(an){ felder.status = 'gesehen'; felder.datum = [e?.status==='gesehen' ? e.datum : '', datum].filter(Boolean).sort().pop() || ''; if(!e?.dienst) felder.dienst = dienstVorschlag(d); }
  speichereEintrag(d, felder); fortschrittNeu(d);
}
function fortschrittNeu(d){
  const box = $('fortschritt'); if(!box) return;
  const offen = [...box.querySelectorAll('details[open]')].map(x=>x.dataset.staffel);
  box.innerHTML = fortschrittHTML(d);
  for(const s of offen){ const det = box.querySelector(`details[data-staffel="${s}"]`); if(det){ det.open = true; staffelZeichnen(d, +s); } }
  naechsteNameZeigen(d);
  const st = $('detail-status'); if(st) st.outerHTML = statusHTML(d);
}
document.addEventListener('toggle', ev => { const det = ev.target; if(det.matches?.('details.staffel') && det.open && aktuell?.id) staffelZeichnen(aktuell, +det.dataset.staffel); }, true);
document.addEventListener('click', async ev => {
  const b = ev.target.closest('[data-folge],[data-folge-an],[data-bis],[data-staffel-alle],[data-staffel-leer]');
  if(!b || !aktuell?.id) return;
  const d = aktuell;
  if(b.dataset.folgeAn){ folgenSetzen(d, [b.dataset.folgeAn], true); toast('✓ Folge gesehen'); return; }
  if(b.dataset.folge){ const e = finde(d); const an = !(e?.folgen && b.dataset.folge in e.folgen); folgenSetzen(d, [b.dataset.folge], an); return; }
  const h = heute();
  if(b.dataset.staffelAlle || b.dataset.staffelLeer){
    const s = +(b.dataset.staffelAlle || b.dataset.staffelLeer);
    const folgen = await staffelOderErsatz(d, s);
    const keys = folgen.filter(f=>!f.datum || f.datum <= h).map(f=>`${s}x${f.e}`);
    if(b.dataset.staffelLeer){ if(!b.dataset.sicher){ b.dataset.sicher = '1'; b.textContent = 'Wirklich alle Haken weg?'; return; } folgenSetzen(d, keys, false); return; }
    const wann = await frageDatum(`Staffel ${s} (${keys.length} Folgen)`); if(wann !== null) folgenSetzen(d, keys, true, wann); return;
  }
  if(b.dataset.bis){
    const [bs, be] = teilKey(b.dataset.bis); const keys = [];
    for(const st of (d.staffelInfo||[])){
      if(st.n > bs) break;
      const folgen = await staffelOderErsatz(d, st.n);
      for(const f of folgen){ if(st.n < bs || f.e <= be){ if(!f.datum || f.datum <= h) keys.push(`${st.n}x${f.e}`); } }
    }
    const wann = await frageDatum(`Alles bis Staffel ${bs}, Folge ${be} (${keys.length} Folgen)`); if(wann === null) return;
    folgenSetzen(d, keys, true, wann); toast(`✓ ${keys.length} Folgen als gesehen markiert`);
  }
});
function weiterschauenHTML(){
  const w = liste.filter(e=>e.typ==='serie' && e.status==='gesehen' && e.staffelInfo && e.folgen && Object.keys(e.folgen).length && naechsteUngesehen(e))
    .sort((a,b)=>(b.datum||'').localeCompare(a.datum||'')).slice(0, 12);
  if(!w.length) return '';
  return `<h2>▶ Weiterschauen</h2><div class="leiste">${w.map(e=>{ const nx = naechsteUngesehen(e); return kachelPlus(e, `<div class="j" style="color:var(--akzent);font-weight:700">S${nx.s} · F${nx.e}</div>`); }).join('')}</div>`;
}

/* ===================== EIGENE LISTEN ===================== */
let aktListe = 'merken';
const listenName = id => id==='merken' ? 'Merkliste' : (einstellungen.listen.find(l=>l.id===id)?.name || '');
function zeigeListen(){
  const L = einstellungen.listen;
  if(aktListe !== 'merken' && !L.some(l=>l.id===aktListe)) aktListe = 'merken';
  const zahl = id => id==='merken' ? liste.filter(e=>e.status==='merken').length : liste.filter(e=>e.listen?.includes(id)).length;
  $('listen-wahl').innerHTML = [`<button class="chip ${aktListe==='merken'?'an':''}" data-liste="merken" type="button">🔖 Merkliste<small>${zahl('merken')}</small></button>`,
    ...L.map(l=>`<button class="chip ${aktListe===l.id?'an':''}" data-liste="${esc(l.id)}" type="button">📋 ${esc(l.name)}<small>${zahl(l.id)}</small></button>`),
    `<button class="chip" data-liste-neu type="button">＋ Neue Liste</button>`].join('');
  $('listen-kopf').innerHTML = aktListe==='merken' ? `<h2 style="margin-top:6px">Will ich noch sehen</h2>`
    : `<div class="lkopf"><h2 style="margin:6px 0">${esc(listenName(aktListe))}</h2><button class="btn zwei klein" type="button" data-liste-umbenennen>✎ Umbenennen</button><button class="btn zwei klein" type="button" data-liste-loeschen>🗑 Löschen</button></div>`;
  const eintraege = (aktListe==='merken' ? liste.filter(e=>e.status==='merken') : liste.filter(e=>e.listen?.includes(aktListe))).sort(sortieren(listenSort));
  $('sort-listen').value = listenSort;
  $('liste-merken').innerHTML = eintraege.length ? eintraege.map(e=>zeile(e)).join('')
    : `<div class="leer">${aktListe==='merken' ? 'Deine Merkliste ist leer.<br>Tippe bei einem Titel auf „Merken“.' : 'Diese Liste ist leer.<br>Öffne einen Titel und tippe auf „📋 Listen“.'}</div>`;
}
function eingabeZeigen(ziel, wert, fertig){
  ziel.innerHTML = `<div class="feld" style="display:flex;gap:8px;margin:8px 0"><input type="text" maxlength="40" value="${esc(wert)}" placeholder="Name der Liste"><button class="btn klein" type="button">OK</button></div>`;
  const inp = ziel.querySelector('input'); inp.focus();
  const ok = () => { const v = inp.value.trim(); if(v) fertig(v); else zeigeListen(); };
  ziel.querySelector('button').onclick = ok; inp.onkeydown = ev => { if(ev.key==='Enter') ok(); if(ev.key==='Escape') zeigeListen(); };
}
function neueListe(name){ const id = 'l' + Date.now().toString(36); einstellungen.listen.push({id, name, t:Date.now()}); einstSichern(); return id; }
document.addEventListener('click', ev => {
  const b = ev.target.closest('[data-liste],[data-liste-neu],[data-liste-umbenennen],[data-liste-loeschen]');
  if(!b || !b.closest('#s-merken')) return;
  if(b.dataset.liste){ aktListe = b.dataset.liste; zeigeListen(); return; }
  if('listeNeu' in b.dataset){ eingabeZeigen($('listen-kopf'), '', name => { aktListe = neueListe(name); zeigeListen(); }); return; }
  if('listeUmbenennen' in b.dataset){ eingabeZeigen($('listen-kopf'), listenName(aktListe), name => { const l = einstellungen.listen.find(x=>x.id===aktListe); if(l){ l.name = name; einstSichern(); } zeigeListen(); }); return; }
  if('listeLoeschen' in b.dataset){
    if(!b.dataset.sicher){ b.dataset.sicher = '1'; b.textContent = 'Wirklich löschen?'; return; }
    const id = aktListe;
    for(const e of liste.filter(x=>x.listen?.includes(id))){ const l = e.listen.filter(x=>x!==id); if(!l.length && e.status==='liste') entferne(e); else speichereEintrag(e, {listen:l}); }
    einstellungen.listen = einstellungen.listen.filter(l=>l.id!==id); einstellungen.listenWeg[id] = Date.now(); einstSichern(); aktListe = 'merken'; zeigeListen(); toast('Liste gelöscht');
  }
});
let ldlgTitel = null;
function listenDialog(d){ ldlgTitel = d; $('ldlg-titel').textContent = 'Listen: ' + d.titel; ldlgZeichnen(); fensterAuf('listen-schleier', () => { if(aktuell) zeichneDetail(aktuell, detailLaedt); }); }
function ldlgZeichnen(){
  const d = ldlgTitel, e = finde(d);
  const zeilen = [{id:'merken', name:'🔖 Merkliste', an: e?.status==='merken', aus: e?.status==='gesehen'}, ...einstellungen.listen.map(l=>({id:l.id, name:'📋 '+l.name, an: !!e?.listen?.includes(l.id)}))];
  $('ldlg-listen').innerHTML = zeilen.map(z=>`<label class="lzeile ${z.aus?'aus':''}"><input type="checkbox" data-ldlg="${esc(z.id)}" ${z.an?'checked':''} ${z.aus?'disabled':''}><span>${esc(z.name)}${z.aus?' <small>(schon gesehen)</small>':''}</span></label>`).join('');
}
function listeUmschalten(d, id){
  const e = finde(d);
  if(id==='merken'){
    if(e?.status==='merken'){ if(e.listen?.length) speichereEintrag(d, {status:'liste'}); else entferne(d); }
    else if(e?.status!=='gesehen') speichereEintrag(d, {status:'merken'});
  } else {
    if(e?.listen?.includes(id)){ const l = e.listen.filter(x=>x!==id); if(!l.length && e.status==='liste') entferne(d); else speichereEintrag(d, {listen:l}); }
    else speichereEintrag(d, {listen:[...(e?.listen||[]), id], status: e?.status || 'liste'});
  }
}
$('ldlg-listen').addEventListener('change', ev => { const c = ev.target.closest('[data-ldlg]'); if(c && ldlgTitel){ listeUmschalten(ldlgTitel, c.dataset.ldlg); ldlgZeichnen(); } });
$('ldlg-anlegen').addEventListener('click', () => { const v = $('ldlg-neu').value.trim(); if(!v || !ldlgTitel) return; const id = neueListe(v); listeUmschalten(ldlgTitel, id); $('ldlg-neu').value=''; ldlgZeichnen(); });
$('ldlg-neu').addEventListener('keydown', ev => { if(ev.key==='Enter') $('ldlg-anlegen').click(); });

/* ===================== MEINE ABOS ===================== */
const aboIds = () => einstellungen.abos.map(a=>String(a.id));
let aboAuswahl = null;
async function zeigeAbos(){
  const ziel = $('abo-wahl');
  if(!tmdbKey){ ziel.innerHTML = '<span class="quelle">Braucht den TMDB-Schlüssel (oben).</span>'; return; }
  try {
    if(!aboAuswahl){
      const [a, b] = await Promise.all([tmdb('/watch/providers/movie', {watch_region:'DE'}), tmdb('/watch/providers/tv', {watch_region:'DE'}).catch(()=>({results:[]}))]);
      const m = new Map(); for(const p of [...(a.results||[]), ...(b.results||[])]) if(!m.has(p.provider_id)) m.set(p.provider_id, p);
      aboAuswahl = [...m.values()].sort((x,y)=>(x.display_priorities?.DE??x.display_priority??99)-(y.display_priorities?.DE??y.display_priority??99)).slice(0, 30)
        .map(p=>({id:p.provider_id, name:p.provider_name, logo:p.logo_path}));
    }
    const ids = aboIds();
    ziel.innerHTML = aboAuswahl.map(p=>`<button class="chip abo ${ids.includes(String(p.id))?'an':''}" data-abo="${p.id}" type="button">${p.logo?`<img src="${IMG}w92${esc(p.logo)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">`:''}${esc(p.name)}</button>`).join('');
  } catch(e){ ziel.innerHTML = '<span class="quelle">Konnte nicht geladen werden. Bist du online?</span>'; }
}
$('abo-wahl').addEventListener('click', ev => {
  const b = ev.target.closest('[data-abo]'); if(!b) return;
  const id = +b.dataset.abo, p = aboAuswahl.find(x=>x.id===id);
  if(aboIds().includes(String(id))) einstellungen.abos = einstellungen.abos.filter(a=>a.id!==id);
  else einstellungen.abos.push({id, name:p?.name||'', logo:p?.logo||''});
  einstSichern(); b.classList.toggle('an');
  if(einstellungen.abos.length && lade(PK('filmarchiv-ent-dienst'), null)===null) entDienst = 'abos';
  entDienste = null; $('ent-raster')?.remove();
});

/* ===================== NEUIGKEITEN ===================== */
let neuigkeiten = lade(PK('filmarchiv-news'), []);
function newsSichern(){ ablegen(PK('filmarchiv-news'), neuigkeiten.slice(0, 60)); newsPunkt(); }
function newsPunkt(){ const b = document.querySelector('nav.unten [data-seite="suche"]'); if(b) b.classList.toggle('punkt', neuigkeiten.some(n=>!n.gelesen)); }
function neuigkeitMelden(key, text){
  if(neuigkeiten.some(n=>n.key===key && n.text===text)) return;
  neuigkeiten.unshift({key, text, zeit:Date.now(), gelesen:false});
}
async function neuigkeitenPruefen(erzwingen){
  if(!tmdbKey) return;
  if(!erzwingen && Date.now() - lade(PK('filmarchiv-news-zeit'), 0) < 6*3600e3) return;
  ablegen(PK('filmarchiv-news-zeit'), Date.now());
  const geprueft = lade(PK('filmarchiv-geprueft'), {}), reihum = (a,b)=>(geprueft[a.key]||0)-(geprueft[b.key]||0); // am längsten nicht geprüfte zuerst
  const serien = liste.filter(e=>e.quelle==='tmdb' && e.typ==='serie' && e.status==='gesehen' && !['Ended','Canceled'].includes(e.serienStatus))
    .sort((a,b)=>reihum(a,b) || (b.datum||'').localeCompare(a.datum||'')).slice(0, 80);
  const merk = liste.filter(e=>e.quelle==='tmdb' && e.status==='merken').sort(reihum).slice(0, 120);
  const h = heute(), abos = aboIds();
  const aufgaben = [
    ...serien.map(e => async () => {
      const d = await tmdb(`/tv/${e.id}`);
      e.staffelInfo = (d.seasons||[]).filter(s=>s.season_number>0 && s.episode_count>0).map(s=>({n:s.season_number, anzahl:s.episode_count, name:s.name}));
      e.letzteFolge = folgeKurz(d.last_episode_to_air); e.naechsteFolge = folgeKurz(d.next_episode_to_air); e.serienStatus = d.status; e.infoT = Date.now(); geprueft[e.key] = Date.now();
      const lf = e.letzteFolge;
      if(lf?.datum && lf.datum <= h && lf.datum > (e.datum||'')){
        const hatFortschritt = e.folgen && Object.keys(e.folgen).length;
        if(!hatFortschritt || naechsteUngesehen(e)) neuigkeitMelden(e.key, `Neue Folge: ${e.titel} – Staffel ${lf.s}, Folge ${lf.e}`);
      }
    }),
    ...merk.map(e => async () => {
      const typ = e.typ==='serie' ? 'tv' : 'movie';
      const w = await tmdb(`/${typ}/${e.id}/watch/providers`);
      const fl = w.results?.DE?.flatrate || [], vorher = e.anbieterJetzt; geprueft[e.key] = Date.now(); anbieterMerken(e, fl); e.infoT = Date.now();
      if(!vorher) return; // erste Prüfung: nur merken, nicht als neu melden
      const neu = fl.filter(p => !vorher.includes(p.provider_name) && (!abos.length || abos.includes(String(p.provider_id)))).map(p=>p.provider_name);
      if(neu.length) neuigkeitMelden(e.key, `${abos.length ? 'Jetzt in deinem Abo' : 'Jetzt im Abo'} bei ${neu.join(', ')}: ${e.titel}`);
    })
  ];
  let i = 0;
  const arbeiter = async () => { while(i < aufgaben.length){ const a = aufgaben[i++]; try { await a(); } catch(err){} } };
  await Promise.all([arbeiter(), arbeiter(), arbeiter()]);
  ablegen(PK('filmarchiv-geprueft'), geprueft); sichern(true); newsSichern();
  if(aktuelleSeite==='suche' && !$('q').value.trim()) zeigeSuche();
}
function newsHTML(){
  const offen = neuigkeiten.filter(n=>!n.gelesen);
  if(!offen.length) return '';
  return `<div class="newsbox"><div class="nkopf"><b>🔔 Neuigkeiten (${offen.length})</b><button type="button" data-news-weg>Alle gelesen</button></div>${offen.slice(0, 10).map(n=>{ const e = index.get(n.key); return `<button class="nzeile" type="button" data-news="${esc(n.key)}" data-news-text="${esc(n.text)}"><div class="mini">${posterHTML(e?.poster, e?.typ)}</div><span>${esc(n.text)}</span></button>`; }).join('')}</div>`;
}
document.addEventListener('click', ev => {
  const b = ev.target.closest('[data-news],[data-news-weg]'); if(!b) return;
  if('newsWeg' in b.dataset){ neuigkeiten.forEach(n=>n.gelesen=true); newsSichern(); zeigeSuche(); return; }
  const n = neuigkeiten.find(x=>x.key===b.dataset.news && x.text===b.dataset.newsText); if(n) n.gelesen = true; newsSichern();
  const e = index.get(b.dataset.news); if(e) oeffne(e);
});

/* ===================== STATISTIK ===================== */
let statJahr = '';
function termine(e){
  const lz = e.laufzeit || 0;
  if(e.typ !== 'serie'){ const s = sichten(e); return (s.length ? s : ['']).map(d=>({d, min:lz, art:'film'})); }
  const t = Object.values(e.folgen||{}).map(d=>({d:d||'', min:lz, art:'folge'}));
  for(const v of (e.verlauf||[])) if(!v.k) t.push({d:v.d||'', min:lz, art:'folge'});
  if(!t.length) t.push({d:e.datum||'', min:0, art:'titel'});
  return t;
}
const stunden = m => { const h = Math.round(m/60); return h >= 48 ? `${zahlFmt(h)} Std. (≈ ${zahlFmt(Math.round(h/24))} Tage)` : `${zahlFmt(h)} Std.`; };
function balkenListe(paare, einheit){
  if(!paare.length) return '<div class="quelle">Noch keine Daten.</div>';
  const max = Math.max(...paare.map(p=>p[1])) || 1;
  return `<div class="bliste">${paare.map(([n, w])=>`<div class="bz"><span class="bl">${esc(n)}</span><span class="bb"><i style="width:${Math.max(2, w/max*100)}%"></i></span><span class="bw">${zahlFmt(w)}${einheit||''}</span></div>`).join('')}</div>`;
}
function saeulen(paare){
  const max = Math.max(...paare.map(p=>p[1])) || 1;
  return `<div class="saeulen">${paare.map(([n, w])=>`<div class="sa" title="${esc(n)}: ${w}"><span class="sw">${w||''}</span><i style="height:${w ? Math.max(3, w/max*100) : 0}%"></i><small>${esc(n)}</small></div>`).join('')}</div>`;
}
function zeigeStatistik(){
  const alle = liste.filter(e=>e.status==='gesehen');
  const jahre = {}; for(const e of alle) for(const t of termine(e)){ const j = t.d.slice(0,4); if(/^\d{4}$/.test(j)) jahre[j] = 1; }
  const jl = Object.keys(jahre).sort((a,b)=>b.localeCompare(a));
  if(statJahr && !jahre[statJahr]) statJahr = '';
  $('stat-jahr').innerHTML = [`<button class="chip ${statJahr?'':'an'}" data-sjahr="" type="button">Alle Jahre</button>`, ...jl.map(j=>`<button class="chip ${j===statJahr?'an':''}" data-sjahr="${j}" type="button">${j}</button>`)].join('');
  if(!alle.length){ $('stat-inhalt').innerHTML = '<div class="leer">Noch nichts gesehen.<br>Markiere Titel als gesehen oder importiere deinen Verlauf (unter „Mehr“).</div>'; return; }
  const imJahr = d => !statJahr || d.startsWith(statJahr);
  let filme = 0, filmMal = 0, serien = 0, folgen = 0, minuten = 0, mitZeit = 0, ohneZeit = 0;
  const genres = {}, dienste = {}, wochentag = [0,0,0,0,0,0,0], proTag = {}, monate = {}, topSerien = [];
  for(const e of alle){
    const t = termine(e).filter(x=>x.d ? imJahr(x.d) : !statJahr);
    if(!t.length) continue;
    if(e.typ === 'serie'){ serien++; const f = t.filter(x=>x.art==='folge').length; folgen += f; if(f) topSerien.push([e, f]); }
    else { filme++; filmMal += t.length; }
    if(e.laufzeit) mitZeit++; else ohneZeit++;
    for(const x of t){
      minuten += x.min; if(!x.d) continue;
      const dt = new Date(x.d + 'T12:00:00'); if(!isNaN(dt)) wochentag[(dt.getDay()+6)%7]++;
      proTag[x.d] = (proTag[x.d]||0) + 1;
      const m = statJahr ? x.d.slice(5,7) : x.d.slice(0,4); monate[m] = (monate[m]||0) + 1;
    }
    for(const g of (e.genres||[])) genres[g] = (genres[g]||0) + 1;
    if(e.dienst) dienste[e.dienst] = (dienste[e.dienst]||0) + 1;
  }
  const rekord = Object.entries(proTag).sort((a,b)=>b[1]-a[1])[0];
  const lieblingsDienst = Object.entries(dienste).sort((a,b)=>b[1]-a[1])[0];
  const zeitSaeulen = statJahr ? MONATE.map((n,i)=>[n.slice(0,3), monate[String(i+1).padStart(2,'0')]||0]) : Object.keys(monate).sort().map(j=>[j, monate[j]]);
  const besteBewertet = alle.filter(e=>(e.sterne||0)>=4 && termine(e).some(x=>x.d ? imJahr(x.d) : !statJahr)).sort((a,b)=>(b.sterne-a.sterne)||(b.datum||'').localeCompare(a.datum||'')).slice(0, 12);
  const anteil = mitZeit + ohneZeit ? Math.round(mitZeit/(mitZeit+ohneZeit)*100) : 0;
  $('stat-inhalt').innerHTML = `
    ${statJahr ? `<div class="rueckblick"><small>Jahresrückblick</small><b>Dein Jahr ${statJahr}</b></div>` : ''}
    <div class="zahlen stat">
      <div class="zahl"><b>${zahlFmt(filme)}</b><span>Filme${filmMal>filme?` (${zahlFmt(filmMal)}× geschaut)`:''}</span></div>
      <div class="zahl"><b>${zahlFmt(serien)}</b><span>Serien</span></div>
      <div class="zahl"><b>${zahlFmt(folgen)}</b><span>Folgen</span></div>
      <div class="zahl breit"><b>${stunden(minuten)}</b><span>Gesamtzeit vor dem Bildschirm${anteil<100?` · Laufzeit bekannt bei ${anteil} % der Titel`:''}</span></div>
      ${lieblingsDienst ? `<div class="zahl"><b style="font-size:16px">${esc(lieblingsDienst[0])}</b><span>Lieblingsdienst</span></div>` : ''}
      ${rekord ? `<div class="zahl"><b>${rekord[1]}</b><span>Rekord an einem Tag (${esc(datumDE(rekord[0]))})</span></div>` : ''}
    </div>
    ${anteil<100 && tmdbKey ? `<div class="hinweisbox">Für genauere Zeiten und Genres: unter „Mehr“ auf <b>🔧 Jetzt vervollständigen</b> tippen.</div>` : ''}
    <div class="abschnitt"><h4>${statJahr ? 'Pro Monat' : 'Pro Jahr'} <span class="quelle">(Filme + Folgen)</span></h4>${saeulen(zeitSaeulen)}</div>
    <div class="abschnitt"><h4>Lieblingsgenres</h4>${balkenListe(Object.entries(genres).sort((a,b)=>b[1]-a[1]).slice(0, 8))}</div>
    <div class="abschnitt"><h4>Streaming-Dienste</h4>${balkenListe(Object.entries(dienste).sort((a,b)=>b[1]-a[1]).slice(0, 8))}</div>
    <div class="abschnitt"><h4>Wochentage</h4>${saeulen(['Mo','Di','Mi','Do','Fr','Sa','So'].map((n,i)=>[n, wochentag[i]]))}</div>
    ${topSerien.length ? `<div class="abschnitt"><h4>Meistgeschaute Serien</h4><div class="raster">${topSerien.sort((a,b)=>b[1]-a[1]).slice(0, 8).map(([e, f])=>kachelPlus(e, `<div class="j" style="color:var(--akzent);font-weight:700">${f} Folgen</div>`)).join('')}</div></div>` : ''}
    ${besteBewertet.length ? `<div class="abschnitt"><h4>Deine Bestbewerteten</h4><div class="raster">${besteBewertet.map(e=>kachelPlus(e, `<div class="j" style="color:var(--gelb)">${'★'.repeat(e.sterne)}</div>`)).join('')}</div></div>` : ''}`;
}
document.addEventListener('click', ev => { const b = ev.target.closest('[data-sjahr]'); if(b){ statJahr = b.dataset.sjahr; zeigeStatistik(); } });

/* ===================== ZUSAMMENFÜHREN (Sync, Sicherung) ===================== */
function gleich(a, b){
  if(a === b) return true;
  if(!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if(Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a).filter(k=>a[k]!==undefined), kb = Object.keys(b).filter(k=>b[k]!==undefined);
  return ka.length === kb.length && ka.every(k => gleich(a[k], b[k]));
}
// Felder, die aus der Filmdatenbank stammen – sie zählen nicht als Änderung durch den Nutzer
const INFO = ['titel','jahr','poster','imdb','laufzeit','genres','imdbWert','staffelInfo','letzteFolge','naechsteFolge','serienStatus','angereichert','anbieterJetzt'];
const infoZeit = e => e.infoT || e.angereichert || 0;
function folgenVereinen(a, b){
  const fa = a.folgen||{}, fb = b.folgen||{}, ta = a.folgenT||{}, tb = b.folgenT||{}, folgen = {}, folgenT = {};
  for(const k of new Set([...Object.keys(fa), ...Object.keys(fb), ...Object.keys(ta), ...Object.keys(tb)])){
    const x = ta[k]||0, y = tb[k]||0;
    if(x === y){ if(k in fa || k in fb) folgen[k] = [fa[k], fb[k]].filter(Boolean).sort()[0] || ''; }
    else { const q = x > y ? fa : fb; if(k in q) folgen[k] = q[k]; }
    if(x || y) folgenT[k] = Math.max(x, y);
  }
  return {folgen, folgenT};
}
const sichtKey = v => (v.d||'') + '|' + (v.n||'') + '|' + (v.s||'');
function verlaufVereinen(a, b){
  const A = a.verlaufT||0, B = b.verlaufT||0, [basis, rest] = A >= B ? [a, b] : [b, a], T = Math.max(A, B);
  const m = new Map((basis.verlauf||[]).map(v=>[sichtKey(v), v]));
  for(const v of (rest.verlauf||[])){
    const h = m.get(sichtKey(v));
    if(h){ if(v.k && !h.k) m.set(sichtKey(v), {...h, k:v.k}); }
    else if(A === B || (v.t||0) > T) m.set(sichtKey(v), v);
  }
  return {verlauf:[...m.values()], verlaufT:T};
}
// Derselbe Eintrag auf zwei Geräten → ein gemeinsamer Stand
function kombiniere(a, b){
  const ga = a.geaendert||0, gb = b.geaendert||0;
  const [neu, alt] = gb > ga || (gb === ga && JSON.stringify(b) > JSON.stringify(a)) ? [b, a] : [a, b];
  const m = {...alt, ...neu};
  const [i1, i2] = infoZeit(a) >= infoZeit(b) ? [a, b] : [b, a];
  for(const f of INFO){ const w = i1[f] ?? i2[f]; if(w !== undefined && w !== null && w !== '') m[f] = w; }
  const iz = Math.max(infoZeit(a), infoZeit(b)); if(iz) m.infoT = iz;
  if(a.folgen || b.folgen || a.folgenT || b.folgenT) Object.assign(m, folgenVereinen(a, b));
  if(a.verlauf || b.verlauf){ const v = verlaufVereinen(a, b); m.verlauf = v.verlauf; if(v.verlaufT) m.verlaufT = v.verlaufT; else delete m.verlaufT; }
  if(a.alias || b.alias) m.alias = [...new Set([...(a.alias||[]), ...(b.alias||[])])].sort();
  m.hinzu = [a.hinzu, b.hinzu].filter(Boolean).sort()[0] || '';
  m.geaendert = Math.max(ga, gb);
  if(m.status === 'gesehen' && m.typ !== 'serie'){ const s = sichten(m); if(s.length) m.datum = s[s.length-1]; }
  return m;
}
function ersetze(ziel, neu){ for(const k of Object.keys(ziel)) if(!(k in neu)) delete ziel[k]; Object.assign(ziel, neu); }
function einstVereinen(a, b){
  a = einstPruefen({...a}); b = einstPruefen({...b});
  const [neu, alt] = b.geaendert > a.geaendert ? [b, a] : [a, b];
  const weg = {...a.listenWeg}; for(const [k, t] of Object.entries(b.listenWeg)) weg[k] = Math.max(weg[k]||0, t);
  const m = new Map(); for(const l of [...neu.listen, ...alt.listen]) if(!m.has(l.id) && !(weg[l.id] >= (l.t||0))) m.set(l.id, l);
  return {...neu, listen:[...m.values()], listenWeg:weg};
}
// z1 = Stand auf diesem Gerät (Objekte bleiben erhalten), z2 = fremder Stand
function vereine(z1, z2){
  const weg = {...(z1.geloescht||{})}; let anders = false;
  for(const [k, t] of Object.entries(z2.geloescht||{})) if(!((weg[k]||0) >= t)){ weg[k] = t; anders = true; }
  const istWeg = e => weg[e.key] && weg[e.key] >= (e.geaendert||0);
  const m = new Map((z1.eintraege||[]).map(e=>[e.key, e])), waisen = [];
  for(const r of (z2.eintraege||[])){
    if(!r || !r.key) continue;
    if(istWeg(r)){ waisen.push(r); continue; }
    const l = m.get(r.key);
    if(!l){ m.set(r.key, r); anders = true; }
    else { const k = kombiniere(l, r); if(!gleich(k, l)){ ersetze(l, k); anders = true; } }
  }
  for(const [k, e] of m) if(istWeg(e)){ waisen.push(e); m.delete(k); anders = true; }
  // Eintrag wurde inzwischen einem anderen Film zugeordnet → neuere Änderungen dorthin übernehmen
  if(waisen.length){
    const ziel = new Map(); for(const e of m.values()) for(const a of (e.alias||[])) ziel.set(a, e);
    for(const w of waisen){ const z = ziel.get(w.key);
      if(z && (w.geaendert||0) > (z.geaendert||0)){ const k = kombiniere({...z, infoT:infoZeit(z)||1}, {...w, key:z.key, quelle:z.quelle, id:z.id, typ:z.typ, infoT:0, angereichert:undefined, nichtGefunden:undefined}); ersetze(z, k); anders = true; } }
  }
  const grenze = Date.now() - 400*864e5; for(const k of Object.keys(weg)) if(weg[k] < grenze) delete weg[k];
  const e1 = einstPruefen({...(z1.einstellungen||{})}), einst = einstVereinen(e1, z2.einstellungen||{});
  if(!gleich(einst, e1)) anders = true;
  return {eintraege:[...m.values()], geloescht:weg, einstellungen:einst, anders};
}
/* Stand je Profil lesen und schreiben */
const zustand = pid => pid === profilId ? {eintraege:liste, geloescht, einstellungen}
  : {eintraege:lade(PK(SPEICHER, pid), []), geloescht:lade(PK('filmarchiv-geloescht', pid), {}), einstellungen:einstPruefen(lade(PK('filmarchiv-einst', pid), null))};
function zustandSetzen(pid, z){
  if(pid === profilId){ liste = z.eintraege; geloescht = z.geloescht; einstellungen = z.einstellungen; neuIndex(); }
  const ok = ablegen(PK(SPEICHER, pid), z.eintraege) && ablegen(PK('filmarchiv-geloescht', pid), z.geloescht) && ablegen(PK('filmarchiv-einst', pid), z.einstellungen);
  if(!ok) toast('Speicher voll – bitte Sicherung herunterladen');
}
function profileVereinen(fremd){
  if(!fremd?.liste) return false;
  const weg = {...profile.weg}; for(const [k, t] of Object.entries(fremd.weg||{})) weg[k] = Math.max(weg[k]||0, t);
  const m = new Map(profile.liste.map(p=>[p.id, p]));
  for(const p of fremd.liste){ const l = m.get(p.id); if(!l || (p.t||0) > (l.t||0)) m.set(p.id, p); }
  const neu = {liste:[...m.values()].filter(p=>p.id==='haupt' || !weg[p.id]), weg};
  if(gleich(neu, profile)) return false;
  profile = neu; ablegen('filmarchiv-profile', profile);
  for(const id of Object.keys(weg)) if(id !== profilId) profilDatenLoeschen(id);
  return true;
}
function profilDatenLoeschen(pid){ if(pid==='haupt') return; for(const k of [SPEICHER,'filmarchiv-geloescht','filmarchiv-einst','filmarchiv-news','filmarchiv-news-zeit','filmarchiv-filter','filmarchiv-ent-dienst','filmarchiv-geprueft','filmarchiv-sort']) try { localStorage.removeItem(PK(k, pid)); } catch(e){} }
const paket = () => ({app:'filmarchiv', v:3, profile, daten:Object.fromEntries(profile.liste.map(p=>[p.id, zustand(p.id)])), tmdbKey});
// Fremdes Paket (Cloud oder Sicherung) einarbeiten; altes Format (v2) gehört zum Hauptprofil
function einarbeiten(p, ziel){
  if(!p || p.app !== 'filmarchiv') return false;
  let anders = false;
  if(p.daten){ if(profileVereinen(p.profile)) anders = true; }
  const daten = p.daten || {[ziel||'haupt']:{eintraege:p.eintraege||[], geloescht:p.geloescht||{}, einstellungen:p.einstellungen||{}}};
  for(const [pid, z] of Object.entries(daten)){
    if(!profile.liste.some(x=>x.id===pid)) continue;
    const r = vereine(zustand(pid), z);
    if(r.anders){ zustandSetzen(pid, {eintraege:r.eintraege, geloescht:r.geloescht, einstellungen:r.einstellungen}); anders = true; }
  }
  if(!tmdbKey && p.tmdbKey){ tmdbKey = p.tmdbKey; try { localStorage.setItem(KEY_SPEICHER, tmdbKey); } catch(e){} hinweisSchluessel(); anders = true; }
  return anders;
}
// Zweites Fenster auf demselben Gerät: Änderungen übernehmen statt überschreiben
window.addEventListener('storage', ev => {
  if(ev.key === PK(SPEICHER) && ev.newValue){ try { const r = vereine(zustand(profilId), {eintraege:JSON.parse(ev.newValue), geloescht:lade(PK('filmarchiv-geloescht'), {}), einstellungen:lade(PK('filmarchiv-einst'), {})}); if(r.anders){ liste = r.eintraege; geloescht = r.geloescht; einstellungen = r.einstellungen; neuIndex(); ansichtNeu(); } } catch(e){} }
});

/* ===================== NOTFALL-KOPIEN ===================== */
function notkopie(grund){ if(liste.length) ablegen('filmarchiv-notkopie', {grund, zeit:Date.now(), profil:profilId, eintraege:liste, einstellungen}); }
function notkopien(){
  const l = [], n = lade('filmarchiv-notkopie', null), v = lade('filmarchiv-sicherung-vor-v2', null);
  if(n?.eintraege) l.push({k:'filmarchiv-notkopie', name:`${n.grund} am ${new Date(n.zeit).toLocaleDateString('de-DE')}`, eintraege:n.eintraege, einstellungen:n.einstellungen});
  if(Array.isArray(v) && v.length) l.push({k:'filmarchiv-sicherung-vor-v2', name:'Automatische Sicherung vom großen Update (November)', eintraege:v});
  return l;
}
function notkopienZeigen(){
  const l = notkopien();
  $('notkopien').innerHTML = l.length ? l.map(x=>`<div class="pzeile"><div class="pm"><b>${esc(x.name)}</b><small>${zahlFmt(x.eintraege.length)} Einträge</small></div><button class="btn zwei klein" type="button" data-nk="${x.k}">↩ Zurückholen</button><button class="btn zwei klein" type="button" data-nkw="${x.k}" aria-label="Kopie löschen">🗑</button></div>`).join('') : '<div class="quelle">Keine Notfall-Kopie vorhanden. Vor „Alle Einträge löschen“ wird automatisch eine angelegt.</div>';
}
$('notkopien').addEventListener('click', ev => {
  const b = ev.target.closest('[data-nk],[data-nkw]'); if(!b) return;
  if(!b.dataset.sicher){ b.dataset.sicher = '1'; b.textContent = b.dataset.nk ? 'Wirklich?' : 'Löschen?'; return; }
  if(b.dataset.nkw){ try { localStorage.removeItem(b.dataset.nkw); } catch(e){} notkopienZeigen(); return; }
  const x = notkopien().find(y=>y.k===b.dataset.nk); if(!x) return;
  const r = zurueckholen(x.eintraege, x.einstellungen); aufraeumen(); notkopienZeigen(); vervollstAnzeigen();
  toast(`✓ ${zahlFmt(r.n)} neu, ${zahlFmt(r.z)} zusammengeführt`);
});
// Einträge aus einer Sicherung übernehmen: gilt als neue Änderung, damit der Sync sie nicht wieder löscht
function zurueckholen(eintraege, einst){
  const jetzt = Date.now(); let n = 0, z = 0;
  for(const e of (eintraege||[])){
    if(!e?.key || !e.titel) continue;
    const alt = index.get(e.key);
    if(alt){ verschmelze(alt, e); alt.geaendert = jetzt; z++; }
    else { liste.push({...e, geaendert:jetzt}); delete geloescht[e.key]; n++; }
  }
  if(einst){ const w = einstPruefen({...einst});
    for(const l of w.listen) if(!einstellungen.listen.some(x=>x.id===l.id)){ einstellungen.listen.push({...l, t:jetzt}); delete einstellungen.listenWeg[l.id]; }
    for(const a of w.abos) if(!einstellungen.abos.some(x=>String(x.id)===String(a.id))) einstellungen.abos.push(a);
    einstSichern(); }
  neuIndex(); sichern();
  return {n, z};
}

/* ===================== SYNC: verschlüsselt im eigenen GitHub-Konto ===================== */
const GIST_NAME = 'Filmarchiv-Sync-v3 (verschlüsselt)', GIST_DATEI = 'filmarchiv-v3.json';
let ghToken = lade('filmarchiv-gh-token', '') || '', gistId = lade('filmarchiv-gist3-id', '') || '';
let syncSchluessel = lade('filmarchiv-sync-schluessel', null); // {salz, key}
let syncLaeuft = false, syncNochmal = false, syncTimer = null, syncZuletzt = lade('filmarchiv-sync-zeit', 0), syncFehler = '', altGeprueft = false, syncEinrichtung = false;
const b64 = u => { let s = ''; for(let i=0;i<u.length;i+=0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i+0x8000)); return btoa(s); };
const vonB64 = s => Uint8Array.from(atob(s), c=>c.charCodeAt(0));
async function strom(u, S, art){ return new Uint8Array(await new Response(new Blob([u]).stream().pipeThrough(new S(art))).arrayBuffer()); }
async function schluesselAus(passwort, salz){
  const roh = await crypto.subtle.importKey('raw', new TextEncoder().encode(passwort.normalize('NFC')), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({name:'PBKDF2', hash:'SHA-256', salt:vonB64(salz), iterations:310000}, roh, 256);
  return {salz, key:b64(new Uint8Array(bits))};
}
const aes = s => crypto.subtle.importKey('raw', vonB64(s.key), 'AES-GCM', false, ['encrypt','decrypt']);
async function verschluesseln(p, s){
  let u = new TextEncoder().encode(JSON.stringify(p)), gz = 0;
  if(window.CompressionStream && window.DecompressionStream){ u = await strom(u, CompressionStream, 'gzip'); gz = 1; }
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const c = new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM', iv}, await aes(s), u));
  return JSON.stringify({app:'filmarchiv', v:3, hinweis:'Verschlüsselt – nur mit dem Sync-Passwort lesbar', salz:s.salz, iv:b64(iv), gz, daten:b64(c)});
}
async function entschluesseln(h, s){
  if(h.salz !== s.salz) throw new Error('PASSWORT');
  let u; try { u = new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM', iv:vonB64(h.iv)}, await aes(s), vonB64(h.daten))); } catch(e){ throw new Error('PASSWORT'); }
  if(h.gz) u = await strom(u, DecompressionStream, 'gzip');
  return JSON.parse(new TextDecoder().decode(u));
}
async function gh(pfad, opt={}){
  const r = await fetch('https://api.github.com' + pfad, {cache:'no-store', ...opt, headers:{Authorization:'Bearer '+ghToken, Accept:'application/vnd.github+json', ...(opt.body ? {'Content-Type':'application/json'} : {})}});
  if(!r.ok) throw new Error('GitHub ' + r.status + ' ' + (opt.method||'GET'));
  return r.status === 204 ? null : r.json();
}
async function gistsAlle(){ const l = []; for(let s=1; s<=5; s++){ const g = await gh(`/gists?per_page=100&page=${s}`); l.push(...g); if(g.length < 100) break; } return l; }
async function gistInhalt(id, datei){
  const g = await gh('/gists/' + id), f = g.files[datei]; if(!f) return null;
  let text = f.content; if(f.truncated){ const r = await fetch(f.raw_url); if(!r.ok) throw new Error('GitHub ' + r.status); text = await r.text(); }
  return JSON.parse(text);
}
const gistFinden = l => l.filter(x=>x.files?.[GIST_DATEI]).sort((a,b)=>String(a.created_at||'').localeCompare(String(b.created_at||'')))[0]?.id || '';
function fehlerText(e){
  const m = String(e?.message||e);
  if(m.includes('PASSWORT')) return 'Das Sync-Passwort passt nicht';
  if(m.includes('401')) return 'Der GitHub-Code ist ungültig oder abgelaufen';
  if(m.includes('403') && /POST|PATCH|DELETE/.test(m) || m.includes('404') && m.includes('POST')) return 'Dem GitHub-Code fehlt das Recht „gist“';
  if(m.includes('403') || m.includes('429')) return 'GitHub macht gerade eine Pause, später nochmal versuchen';
  if(m.includes('404')) return 'Der Cloud-Speicher wurde nicht gefunden, beim nächsten Abgleich wird er neu angelegt';
  return 'Keine Verbindung';
}
async function syncJetzt(){
  if(!ghToken) return false;
  if(!syncSchluessel){ syncAnzeigen(); return false; }
  if(syncLaeuft){ syncNochmal = true; return false; }
  syncLaeuft = true; syncAnzeigen(); let ok = false;
  try {
    let alte = [];
    if(!gistId || !altGeprueft){
      const l = await gistsAlle(); if(!gistId){ gistId = gistFinden(l); ablegen('filmarchiv-gist3-id', gistId); }
      alte = l.filter(x=>x.description==='Filmarchiv-Sync' && x.files?.['filmarchiv.json']);
    }
    let fern = null;
    if(gistId){ const h = await gistInhalt(gistId, GIST_DATEI); if(h) fern = await entschluesseln(h, syncSchluessel); }
    let neu = fern ? einarbeiten(fern) : false;
    for(const a of alte){ const h = await gistInhalt(a.id, 'filmarchiv.json'); if(einarbeiten(h, 'haupt')) neu = true; }
    if(neu) ansichtNeu();
    const p = JSON.parse(JSON.stringify(paket()));
    if(!fern || !gleich(p, fern)){
      const body = JSON.stringify({...(gistId ? {} : {description:GIST_NAME, public:false}), files:{[GIST_DATEI]:{content:await verschluesseln(p, syncSchluessel)}}});
      const g = await gh('/gists' + (gistId ? '/' + gistId : ''), {method:gistId ? 'PATCH' : 'POST', body});
      if(!gistId){ gistId = g.id; ablegen('filmarchiv-gist3-id', gistId); }
    }
    // Alte, unverschlüsselte Ablage erst löschen, wenn die neue nachweislich lesbar ist
    if(alte.length){ const k = await entschluesseln(await gistInhalt(gistId, GIST_DATEI), syncSchluessel); if(k?.daten?.haupt) for(const a of alte) await gh('/gists/' + a.id, {method:'DELETE'}); }
    altGeprueft = true; syncZuletzt = Date.now(); ablegen('filmarchiv-sync-zeit', syncZuletzt); syncFehler = ''; ok = true;
  } catch(e){
    syncFehler = fehlerText(e);
    if(String(e.message).includes('404')){ gistId = ''; ablegen('filmarchiv-gist3-id', ''); }
    if(String(e.message).includes('PASSWORT')){ syncSchluessel = null; try { localStorage.removeItem('filmarchiv-sync-schluessel'); } catch(x){} }
  } finally {
    syncLaeuft = false; syncAnzeigen();
    if(syncNochmal){ syncNochmal = false; syncBald(); }
  }
  return ok;
}
syncBald = () => { if(!ghToken || !syncSchluessel) return; clearTimeout(syncTimer); syncTimer = setTimeout(syncJetzt, 3000); };
async function syncEinrichten(token, pw, pw2, neuAnfangen){
  if(syncLaeuft) return 'Es läuft gerade ein Abgleich, bitte gleich nochmal tippen.';
  const vorher = ghToken; ghToken = token; syncEinrichtung = true; // Formular so lange stehen lassen
  try {
    const l = await gistsAlle(); let id = gistFinden(l);
    if(id && neuAnfangen){ await gh('/gists/' + id, {method:'DELETE'}); id = ''; }
    let s;
    if(id){ const h = await gistInhalt(id, GIST_DATEI); s = await schluesselAus(pw, h.salz); await entschluesseln(h, s); }
    else {
      if(pw.length < 8) throw new Error('KURZ'); if(pw !== pw2) throw new Error('UNGLEICH');
      s = await schluesselAus(pw, b64(crypto.getRandomValues(new Uint8Array(16))));
    }
    gistId = id; ablegen('filmarchiv-gist3-id', id); syncSchluessel = s; altGeprueft = false;
    if(!await syncJetzt()){ const f = syncFehler; if(!vorher) ghToken = ''; syncSchluessel = null; syncFehler = ''; return f || 'Hat nicht geklappt'; }
    ablegen('filmarchiv-gh-token', token); ablegen('filmarchiv-sync-schluessel', s); return '';
  } catch(e){
    ghToken = vorher; const m = String(e.message);
    return m==='KURZ' ? 'Das Passwort braucht mindestens 8 Zeichen.' : m==='UNGLEICH' ? 'Die beiden Passwörter sind nicht gleich. (Beim ersten Gerät bitte zweimal eingeben.)' : fehlerText(e) + '.';
  } finally { syncEinrichtung = false; }
}
function syncAnzeigen(){
  const p = $('sync-punkt'), pause = ghToken && !syncSchluessel;
  p.className = 'syncpunkt ' + (!ghToken ? '' : syncLaeuft ? 'laeuft' : pause || syncFehler ? 'fehler' : 'ok');
  p.title = !ghToken ? 'Sync aus' : pause ? 'Sync pausiert: Passwort fehlt' : syncFehler ? 'Sync-Fehler: ' + syncFehler : 'Sync aktiv';
  $('sync-hinweis').innerHTML = pause ? `<div class="hinweisbox"><b>🔐 Sync ist pausiert.</b> Deine Daten werden ab jetzt verschlüsselt. Lege dafür einmal ein Sync-Passwort fest. Bis dahin bleibt alles sicher auf diesem Gerät.<br><button class="btn klein" type="button" data-zu="einst" data-sprung="sync-bereich">Passwort festlegen</button></div>` : '';
  if(syncEinrichtung) return;
  const b = $('sync-bereich');
  const stand = [!!ghToken, !!syncSchluessel, syncFehler, syncLaeuft, syncZuletzt].join('|');
  if(!ghToken || !syncSchluessel){
    const art = ghToken ? 'pw' : 'neu'; if(b.dataset.art === art) return; b.dataset.art = art; // Eingaben nicht überschreiben
    b.innerHTML = (ghToken ? `<p><b>Es fehlt nur noch das Sync-Passwort.</b> ${syncFehler ? esc(syncFehler)+'. ' : ''}Mit dem Passwort werden deine Daten verschlüsselt, bevor sie zu GitHub gehen.</p>` : `<p>Mit Sync hast du auf Handy, Tablet und PC dieselbe Liste. Alles wird <b>mit deinem Passwort verschlüsselt</b> und dann in deinem GitHub-Konto gespeichert. Das ist kostenlos.</p>
      <ol><li>Bei GitHub angemeldet sein und diesen Link öffnen: <a href="https://github.com/settings/tokens/new?scopes=gist&description=Filmarchiv-Sync" target="_blank" rel="noopener">github.com/settings/tokens/new</a></li>
      <li>Bei <b>„Expiration“</b> am besten <b>„No expiration“</b> wählen. Der Haken bei <b>„gist“</b> ist schon gesetzt.</li>
      <li>Unten auf <b>„Generate token“</b> tippen, den Code (beginnt mit <code>ghp_</code>) kopieren und hier einfügen.</li></ol>
      <div class="feld"><label for="gh-token">GitHub-Code</label><input id="gh-token" type="password" placeholder="ghp_…" autocomplete="off" spellcheck="false"></div>`) +
      `<div class="feld"><label for="sync-pw">Sync-Passwort (mindestens 8 Zeichen)</label><input id="sync-pw" type="password" autocomplete="new-password"></div>
      <div class="feld"><label for="sync-pw2">Passwort wiederholen (nur beim ersten Gerät nötig)</label><input id="sync-pw2" type="password" autocomplete="new-password"></div>
      <p class="quelle">Schreib dir das Passwort auf. Auf jedem weiteren Gerät gibst du dasselbe ein. Niemand kann es für dich zurücksetzen.</p>
      <div class="knoepfe"><button class="btn" id="sync-verbinden" type="button">🔐 Verbinden</button><button class="btn zwei" id="sync-vergessen" type="button">Passwort vergessen?</button>${ghToken?'<button class="btn zwei" id="sync-trennen" type="button">Sync abschalten</button>':''}</div><div id="sync-meldung" class="quelle" role="status"></div>`;
    const los = async neu => {
      const t = ghToken || $('gh-token').value.trim(), pw = $('sync-pw').value; if(!t || !pw){ $('sync-meldung').textContent = 'Bitte alle Felder ausfüllen.'; return; }
      $('sync-meldung').textContent = 'Wird verbunden …'; const f = await syncEinrichten(t, pw, $('sync-pw2').value, neu);
      if(f){ $('sync-meldung').textContent = '✗ ' + f; return; }
      b.dataset.art = ''; syncAnzeigen(); toast('✓ Sync ist verbunden');
    };
    $('sync-verbinden').onclick = () => los(false);
    $('sync-vergessen').onclick = ev => { const k = ev.currentTarget; if(!k.dataset.sicher){ k.dataset.sicher = '1'; k.textContent = 'Cloud leeren und neu anfangen'; $('sync-meldung').textContent = 'Das löscht den Stand in der Cloud und lädt die Daten von DIESEM Gerät mit dem neuen Passwort hoch. Neues Passwort oben zweimal eingeben, dann nochmal tippen.'; return; } los(true); };
    if($('sync-trennen')) $('sync-trennen').onclick = syncTrennen;
    return;
  }
  if(b.dataset.art === 'an' && b.dataset.stand === stand) return; b.dataset.art = 'an'; b.dataset.stand = stand;
  const zeit = syncZuletzt ? new Date(syncZuletzt).toLocaleString('de-DE', {day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit'}) : '–';
  b.innerHTML = `<div class="status ${syncFehler?'':'ja'}"><b>${syncFehler ? '⚠ Sync-Problem' : '✓ Sync ist eingeschaltet'}</b>${syncFehler ? esc(syncFehler) + ' · ' : ''}Zuletzt abgeglichen: ${esc(zeit)}${syncLaeuft ? ' · läuft gerade …' : ''}</div>
    <p>Deine Daten sind mit deinem Passwort verschlüsselt. Änderungen werden nach wenigen Sekunden übertragen und beim Öffnen abgeholt.</p>
    <div class="knoepfe"><button class="btn zwei" id="sync-jetzt" type="button">🔄 Jetzt abgleichen</button><button class="btn zwei" id="sync-trennen" type="button">Trennen</button></div>`;
  $('sync-jetzt').onclick = () => syncJetzt(); $('sync-trennen').onclick = syncTrennen;
}
function syncTrennen(ev){
  const k = ev.currentTarget; if(!k.dataset.sicher){ k.dataset.sicher = '1'; k.textContent = 'Wirklich trennen?'; return; }
  ghToken = ''; gistId = ''; syncSchluessel = null; syncFehler = ''; for(const x of ['filmarchiv-gh-token','filmarchiv-gist3-id','filmarchiv-gist-id','filmarchiv-sync-schluessel']) try { localStorage.removeItem(x); } catch(e){}
  $('sync-bereich').dataset.art = ''; syncAnzeigen(); toast('Sync getrennt (Daten bleiben auf diesem Gerät)');
}
function ansichtNeu(){
  if($('detail').classList.contains('an') || fenster.length) return;
  if(aktuelleSeite==='gesehen') zeigeGesehen(); else if(aktuelleSeite==='merken') zeigeListen(); else if(aktuelleSeite==='stat') zeigeStatistik(); else if(aktuelleSeite==='suche' && !$('q').value.trim()) zeigeSuche();
  profilKnopf();
}
document.addEventListener('visibilitychange', () => { if(document.visibilityState==='visible'){ if(Date.now() - syncZuletzt > 20000) syncJetzt(); neuigkeitenPruefen(false); } });

/* ===================== FENSTER (Dialoge) mit Zurück-Taste und Esc ===================== */
const fenster = []; let fensterFertig = null;
function fensterAuf(id, beimSchliessen){ $(id).classList.add('an'); fenster.push({id, beimSchliessen}); history.pushState({fenster:fenster.length}, ''); const f = $(id).querySelector('[data-fokus]'); if(f) f.focus(); }
function fensterWeg(){ const f = fenster.pop(); if(!f) return; $(f.id).classList.remove('an'); f.beimSchliessen?.(); const k = fensterFertig; fensterFertig = null; k?.(); }
function fensterZu(){ return new Promise(ok => { if(!fenster.length || fensterFertig) return ok(); fensterFertig = ok; history.back(); }); }
document.addEventListener('click', ev => { if(ev.target.classList?.contains('schleier') || ev.target.closest('[data-fensterzu]')) fensterZu(); });
document.addEventListener('keydown', ev => {
  if(ev.key !== 'Escape' || ev.defaultPrevented) return;
  const m = $('kfMenue'); if(m && !m.hidden){ m.hidden = true; return; }
  if($('vorschlaege').classList.contains('an')) return;
  if(fenster.length) fensterZu(); else if($('detail').classList.contains('an')) $('detail-zu').click();
});

/* ===================== WANN GESEHEN? (ganze Staffel, „bis hier“) ===================== */
function frageDatum(text){ return new Promise(ok => {
  let wahl = null; $('wann-text').textContent = text; $('wann-datum').value = ''; $('wann-datum').max = heute();
  const nimm = w => { wahl = w; fensterZu(); };
  $('wann-heute').onclick = () => nimm(heute()); $('wann-unbekannt').onclick = () => nimm('');
  $('wann-ok').onclick = () => { const v = $('wann-datum').value; if(v) nimm(v); else $('wann-datum').focus(); };
  fensterAuf('wann-schleier', () => ok(wahl));
}); }

/* ===================== OFFLINE-INFOS (IndexedDB) ===================== */
let offDB = null;
function offOeffnen(){ return offDB || (offDB = new Promise((ok, nein) => { try { const r = indexedDB.open('filmarchiv', 1); r.onupgradeneeded = () => r.result.createObjectStore('details'); r.onsuccess = () => ok(r.result); r.onerror = () => nein(r.error); } catch(e){ nein(e); } })); }
async function offTun(art, fn){ const db = await offOeffnen(); return new Promise((ok, nein) => { const s = db.transaction('details', art).objectStore('details'), r = fn(s); r.onsuccess = () => ok(r.result); r.onerror = () => nein(r.error); }); }
const OFF_FELDER = ['key','quelle','id','imdb','typ','titel','original','jahr','poster','beschreibung','slogan','genres','laufzeit','staffeln','folgen','status','fsk','imdbWert','tmdbWert','regie','regieLabel','besetzung','land','sender','staffelInfo','letzteFolge','naechsteFolge'];
async function offSpeichern(d){ try { const o = {}; for(const f of OFF_FELDER) if(d[f] !== undefined) o[f] = d[f]; o.besetzung = (d.besetzung||[]).slice(0, 10); await offTun('readwrite', s=>s.put(o, d.key)); } catch(e){} }
const offLesen = key => offTun('readonly', s=>s.get(key)).catch(()=>null);
const offKeys = () => offTun('readonly', s=>s.getAllKeys()).then(k=>new Set(k)).catch(()=>new Set());
let offLaeuft = false, offStopp = false;
async function offAnzeigen(){
  if(offLaeuft) return; const k = await offKeys(), da = liste.filter(e=>k.has(e.key)).length;
  $('off-status').textContent = `${zahlFmt(da)} von ${zahlFmt(liste.length)} Titeln sind auch ohne Internet mit Handlung und Besetzung lesbar.`;
  $('off-start').hidden = !tmdbKey || da >= liste.filter(e=>e.quelle==='tmdb').length;
}
$('off-start').addEventListener('click', async () => {
  if(offLaeuft){ offStopp = true; return; } offLaeuft = true; offStopp = false; $('off-start').textContent = '⏸ Anhalten';
  const k = await offKeys(), a = liste.filter(e=>e.quelle==='tmdb' && !k.has(e.key)); let i = 0, ok = 0, fehl = 0;
  const arbeiter = async () => { while(i < a.length && !offStopp && fehl < 8){ const e = a[i++]; try { await offSpeichern(await details(e, true)); ok++; fehl = 0; } catch(x){ fehl++; } $('off-status').textContent = `Wird gespeichert: ${ok} von ${a.length} …`; } };
  await Promise.all([arbeiter(), arbeiter(), arbeiter(), arbeiter()]);
  offLaeuft = false; $('off-start').textContent = '📴 Für offline speichern'; await offAnzeigen();
  toast(fehl >= 8 ? 'Abgebrochen – keine Verbindung?' : `✓ ${ok} Titel offline gespeichert`);
});

/* ===================== ZUORDNUNG KORRIGIEREN ===================== */
let korrEintrag = null, korrTreffer = [], korrNr = 0, korrTimer;
function korrektur(e){ korrEintrag = e; $('korr-alt').textContent = `Bisher: ${e.titel}${e.jahr?' ('+e.jahr+')':''}${e.importTitel && e.importTitel!==e.titel ? ` · Im Verlauf stand: „${e.importTitel}“` : ''}`; $('korr-q').value = e.importTitel || e.titel; fensterAuf('korr-schleier'); korrSuchen(); }
async function korrSuchen(){
  const t = $('korr-q').value.trim(), nr = ++korrNr, z = $('korr-liste'); if(!t){ z.innerHTML = ''; return; }
  z.innerHTML = '<div class="laden">Suche läuft …</div>';
  try { const d = await tmdb('/search/multi', {query:t, include_adult:'false'}); if(nr !== korrNr) return;
    korrTreffer = (d.results||[]).filter(r=>r.media_type==='movie'||r.media_type==='tv').map(ausTmdb);
    z.innerHTML = korrTreffer.length ? korrTreffer.map((x,i)=>`<button class="zeile" type="button" data-korr="${i}"><div class="mini">${posterHTML(x.poster,x.typ)}</div><div class="mitte"><div class="t">${esc(x.titel)}</div><div class="u">${esc([x.typ==='serie'?'Serie':'Film', x.jahr].filter(Boolean).join(' · '))}</div></div></button>`).join('') : '<div class="leer">Nichts gefunden. Versuche den Originaltitel.</div>';
  } catch(e){ if(nr === korrNr) z.innerHTML = '<div class="leer">Suche fehlgeschlagen. Bist du online?</div>'; }
}
$('korr-q').addEventListener('input', () => { clearTimeout(korrTimer); korrTimer = setTimeout(korrSuchen, 400); });
$('korr-liste').addEventListener('click', async ev => {
  const b = ev.target.closest('[data-korr]'); if(!b || !korrEintrag) return;
  const neu = umhaengen(korrEintrag, korrTreffer[+b.dataset.korr]); korrEintrag = null;
  await fensterZu(); toast('✓ Zuordnung geändert');
  const oben = stapel[stapel.length-1]; if(oben?.art === 'titel' && $('detail').classList.contains('an')){ oben.t = neu; zeigeOben(); }
  anreichern(neu).then(()=>sichern()).catch(()=>{}).finally(()=>{ if(aktuelleSeite==='einst') pruefAnzeigen(); });
});
function umhaengen(e, t){
  const jetzt = Date.now(), alt = e.key;
  if(alt === t.key){ e.bestaetigt = true; delete e.mehrdeutig; e.geaendert = jetzt; sichern(); return e; }
  const n = {key:t.key, quelle:t.quelle, id:t.id, typ:t.typ, titel:t.titel, jahr:t.jahr, poster:t.poster, imdb:'', status:e.status, datum:e.datum||'', dienst:e.dienst||'', sterne:e.sterne||0, notiz:e.notiz||'', listen:e.listen||[], hinzu:e.hinzu, importTitel:e.importTitel||e.titel,
    verlauf:(e.verlauf||[]).map(({k, ...v})=>v), alias:[...(e.alias||[]), alt], bestaetigt:true, geaendert:jetzt, infoT:jetzt};
  liste = liste.filter(x=>x!==e); geloescht[alt] = jetzt; delete geloescht[t.key];
  let ziel = index.get(t.key); if(ziel && ziel !== e){ verschmelze(ziel, n); ziel.geaendert = jetzt; ziel.bestaetigt = true; } else { ziel = n; liste.push(n); }
  neuIndex(); sichern(); return ziel;
}
const pruefListe = () => liste.filter(e => !e.bestaetigt && (e.nichtGefunden || e.mehrdeutig || (e.quelle==='tmdb' && e.importTitel && aehnlich(e.importTitel, e.titel) < .5))).sort((a,b)=>(b.nichtGefunden?1:0)-(a.nichtGefunden?1:0) || (b.datum||'').localeCompare(a.datum||''));
let pruefZahl = 15;
function pruefAnzeigen(){
  const l = pruefListe(); $('pruef-block').style.display = l.length && tmdbKey ? '' : 'none'; $('pruef-anzahl').textContent = zahlFmt(l.length);
  $('pruef-liste').innerHTML = l.slice(0, pruefZahl).map(e=>`<div class="pzeile"><div class="mini">${posterHTML(e.poster,e.typ)}</div><div class="pm"><small>${e.nichtGefunden ? 'Nicht gefunden' : e.mehrdeutig ? 'Mehrere Filme heißen so' : 'Name weicht ab'}</small><b>${esc(e.importTitel||e.titel)}</b>${e.nichtGefunden ? '' : `<small>→ ${esc(e.titel)}${e.jahr?' ('+esc(e.jahr)+')':''}</small>`}</div><button class="btn zwei klein" type="button" data-pok="${esc(e.key)}">${e.nichtGefunden ? 'So lassen' : '✓ Passt'}</button><button class="btn klein" type="button" data-pneu="${esc(e.key)}">✎ Ändern</button></div>`).join('') + (l.length > pruefZahl ? `<div class="mitte-k"><button class="btn zwei klein" type="button" data-pmehr>Weitere ${zahlFmt(l.length-pruefZahl)} zeigen</button></div>` : '');
}
$('pruef-liste').addEventListener('click', ev => {
  const b = ev.target.closest('[data-pok],[data-pneu],[data-pmehr]'); if(!b) return;
  if('pmehr' in b.dataset){ pruefZahl += 50; pruefAnzeigen(); return; }
  const e = index.get(b.dataset.pok || b.dataset.pneu); if(!e) return;
  if(b.dataset.pok){ e.bestaetigt = true; e.geaendert = Date.now(); sichern(); pruefAnzeigen(); } else korrektur(e);
});

/* ===================== WAS SCHAUEN WIR HEUTE? ===================== */
const wf = lade('filmarchiv-wuerfel', {q:'merken', typ:'', zeit:''}); let wfLetzte = [], wfNr = 0;
function wfChips(){ for(const [id, k, l] of [['wf-q','q',[['merken','🔖 Merkliste'],['abos', einstellungen.abos.length?'⭐ Meine Abos':'🌍 Alle Filme']]],['wf-typ','typ',[['','Egal'],['film','🎬 Film'],['serie','📺 Serie']]],['wf-zeit','zeit',[['','Egal'],['100','bis 100 Min.'],['130','bis 130 Min.']]]]) $(id).innerHTML = l.map(([w,n])=>`<button class="chip ${wf[k]===w?'an':''}" type="button" data-wf="${k}" data-w="${w}">${n}</button>`).join(''); $('wf-zeitblock').hidden = wf.typ==='serie'; }
async function wuerfeln(){
  const nr = ++wfNr, z = $('wf-ergebnis'); z.innerHTML = '<div class="laden">Wird gewürfelt …</div>'; let t = null, warum = '';
  try {
    if(wf.q === 'merken'){
      let l = liste.filter(e=>e.status==='merken' && (!wf.typ || e.typ===wf.typ) && (!wf.zeit || e.typ==='serie' || (e.laufzeit && e.laufzeit <= +wf.zeit)));
      const frisch = l.filter(e=>!wfLetzte.includes(e.key)); if(frisch.length) l = frisch;
      t = l[Math.floor(Math.random()*l.length)]; warum = 'Aus deiner Merkliste';
      if(!t){ z.innerHTML = '<div class="leer">Auf deiner Merkliste ist nichts Passendes. Wähle oben die andere Quelle oder andere Filter.</div>'; return; }
    } else {
      if(!tmdbKey){ z.innerHTML = '<div class="leer">Dafür braucht die App den TMDB-Schlüssel (unter „Mehr“).</div>'; return; }
      const typ = wf.typ==='serie' ? 'tv' : wf.typ==='film' ? 'movie' : Math.random() < .65 ? 'movie' : 'tv';
      const p = {include_adult:'false', sort_by:'popularity.desc', watch_region:'DE', 'vote_count.gte':typ==='tv'?'150':'400', 'vote_average.gte':'6.8', page:String(1+Math.floor(Math.random()*8))};
      if(einstellungen.abos.length){ p.with_watch_providers = aboIds().join('|'); p.with_watch_monetization_types = 'flatrate'; }
      if(wf.zeit && typ==='movie') p['with_runtime.lte'] = wf.zeit;
      let d = await tmdb('/discover/'+typ, p); if(!d.results?.length) d = await tmdb('/discover/'+typ, {...p, page:'1'});
      const l = (d.results||[]).map(r=>({...ausTmdb({...r, media_type:typ}), text:r.overview})).filter(x=>finde(x)?.status!=='gesehen' && !wfLetzte.includes(x.key));
      t = l[Math.floor(Math.random()*l.length)]; warum = einstellungen.abos.length ? 'In deinen Abos, noch nicht gesehen' : 'Gut bewertet, noch nicht gesehen';
      if(!t && nr === wfNr){ z.innerHTML = '<div class="leer">Nichts Neues gefunden. Tippe nochmal auf Würfeln.</div>'; return; }
    }
  } catch(e){ if(nr === wfNr) z.innerHTML = '<div class="leer">Hat nicht geklappt. Bist du online?</div>'; return; }
  if(nr !== wfNr) return; wfLetzte = [...wfLetzte, t.key].slice(-25);
  z.innerHTML = `<div class="wfkarte">${posterHTML(t.poster,t.typ)}<div><small>${warum}</small><b>${esc(t.titel)}</b><span>${esc([t.typ==='serie'?'Serie':'Film', t.jahr, t.laufzeit?t.laufzeit+' Min.':''].filter(Boolean).join(' · '))}</span>${t.text?`<p class="kurz">${esc(t.text)}</p>`:''}</div></div>`;
  const k = document.createElement('button'); k.className = 'btn zwei'; k.type = 'button'; k.textContent = '→ Ansehen'; k.onclick = async () => { await fensterZu(); oeffne(t); }; z.append(k);
}
$('wf-schleier').addEventListener('click', ev => { const b = ev.target.closest('[data-wf]'); if(b){ wf[b.dataset.wf] = b.dataset.w; ablegen('filmarchiv-wuerfel', wf); wfChips(); wuerfeln(); } });
$('wf-los').addEventListener('click', wuerfeln);
document.addEventListener('click', ev => { if(ev.target.closest('[data-wuerfel]')){ if(wf.q==='merken' && !liste.some(e=>e.status==='merken')) wf.q = 'abos'; wfChips(); fensterAuf('wf-schleier'); wuerfeln(); } });

/* ===================== PROFILE ===================== */
const SYMBOLE = ['🎬','🍿','👩','👨','👧','👦','🦊','🐱','🚀','⚽','🎧','🌸'];
const profilJetzt = () => profile.liste.find(p=>p.id===profilId) || profile.liste[0];
function profilKnopf(){ const p = profilJetzt(); $('profil-knopf').textContent = p.symbol; $('profil-knopf').title = 'Profil: ' + p.name; $('kopf-unter').textContent = profile.liste.length > 1 ? 'Profil: ' + p.name : 'Filme & Serien im Blick'; }
function profilSpeichern(){ ablegen('filmarchiv-profile', profile); profilKnopf(); profilZeichnen(); syncBald(); }
function profilZeichnen(){ $('profil-liste').innerHTML = profile.liste.map(p=>`<div class="pzeile ${p.id===profilId?'an':''}"><button class="psym" type="button" data-psym="${p.id}" aria-label="Symbol ändern">${p.symbol}</button><button class="pwahl" type="button" data-pwahl="${p.id}"><b>${esc(p.name)}</b><small>${p.id===profilId?'Gerade aktiv':'Antippen zum Wechseln'}</small></button><button class="btn zwei klein" type="button" data-pname="${p.id}" aria-label="Umbenennen">✎</button>${p.id==='haupt'||p.id===profilId?'':`<button class="btn zwei klein" type="button" data-pweg="${p.id}" aria-label="Löschen">🗑</button>`}</div>`).join(''); }
$('profil-knopf').addEventListener('click', () => { profilZeichnen(); fensterAuf('profil-schleier'); });
$('profil-liste').addEventListener('click', ev => {
  const b = ev.target.closest('button'); if(!b) return; const d = b.dataset, p = profile.liste.find(x=>x.id===(d.psym||d.pwahl||d.pname||d.pweg)); if(!p) return;
  if(d.psym){ p.symbol = SYMBOLE[(SYMBOLE.indexOf(p.symbol)+1)%SYMBOLE.length]; p.t = Date.now(); profilSpeichern(); }
  else if(d.pwahl){ if(p.id===profilId){ fensterZu(); return; } ablegen('filmarchiv-profil-aktiv', p.id); fensterZu().then(()=>location.reload()); }
  else if(d.pname){ const w = b.closest('.pzeile').querySelector('.pwahl'), i = document.createElement('input'); i.type = 'text'; i.maxLength = 24; i.value = p.name; i.className = 'pname'; w.replaceWith(i); i.focus(); i.select(); let fertig = false; const ok = () => { if(fertig) return; fertig = true; const v = i.value.trim(); if(v){ p.name = v; p.t = Date.now(); } profilSpeichern(); }; i.onblur = ok; i.onkeydown = e => { if(e.key==='Enter') ok(); }; }
  else if(d.pweg){ if(!b.dataset.sicher){ b.dataset.sicher = '1'; b.textContent = 'Profil und Liste löschen?'; return; } profile.liste = profile.liste.filter(x=>x!==p); profile.weg[p.id] = Date.now(); profilDatenLoeschen(p.id); profilSpeichern(); }
});
$('profil-neu').addEventListener('submit', ev => { ev.preventDefault(); const n = $('profil-name').value.trim(); if(!n) return; const id = 'p' + Date.now().toString(36);
  profile.liste.push({id, name:n, symbol:SYMBOLE[profile.liste.length % SYMBOLE.length], t:Date.now()}); ablegen(PK('filmarchiv-einst', id), einstPruefen({abos:einstellungen.abos, geaendert:Date.now()})); $('profil-name').value = ''; profilSpeichern(); toast(`✓ Profil „${n}“ angelegt`); });

/* ===================== STARTSEITE: Bento-Kacheln ===================== */
function bentoHTML(){
  const g = liste.filter(e=>e.status==='gesehen'), s = g.filter(e=>e.typ==='serie').length, m = liste.filter(e=>e.status==='merken').length, j = String(new Date().getFullYear());
  const jz = g.filter(e=>tage(e).some(d=>d.startsWith(j))).length;
  return `<div class="bento">
    <button class="bk breit" style="--f:var(--gruen)" type="button" data-zu="gesehen"><small>Gesehen</small><b class="gross">${zahlFmt(g.length)}</b><span>${zahlFmt(g.length-s)} Film${g.length-s===1?'':'e'} · ${zahlFmt(s)} Serie${s===1?'':'n'}</span><i>✓</i></button>
    <button class="bk" style="--f:var(--violett)" type="button" data-wuerfel><small>Zufall</small><b>Was schauen wir heute?</b><i>🎲</i></button>
    <button class="bk" style="--f:var(--blau)" type="button" data-zu="merken"><small>Merkliste</small><b class="gross">${zahlFmt(m)}</b><span>noch zu sehen</span></button>
    <button class="bk" style="--f:var(--gold)" type="button" data-zu="stat"><small>Jahr ${j}</small><b class="gross">${zahlFmt(jz)}</b><span>zur Statistik</span></button>
    <button class="bk" style="--f:var(--akzent)" type="button" data-zu="entdecken"><small>Entdecken</small><b>Nach Dienst, Genre, Jahr</b><i>🧭</i></button></div>`;
}
const leiste = html => `<div class="leiste">${html}</div>`;
// „✓ Gesehen“ auf schon sichtbaren Kacheln auffrischen
function markenNeu(){ document.querySelectorAll('.wrap .kachel[data-t]').forEach(k => { try { const t = JSON.parse(k.dataset.t), e = finde(t); k.querySelector('.marke')?.remove(); if(e && sichtbar(e)) k.insertAdjacentHTML('afterbegin', markeHTML(e)); } catch(x){} }); }

/* ===================== HELL / DUNKEL ===================== */
function themaSetzen(t){
  document.documentElement.dataset.thema = t;
  $('thema-knopf').textContent = t==='hell' ? '🌙' : '☀️';
  $('thema-knopf').setAttribute('aria-label', t==='hell' ? 'Auf Dunkel umschalten' : 'Auf Hell umschalten');
  document.querySelector('meta[name="theme-color"]').content = t==='hell' ? '#f3f5f9' : '#05080d';
}
themaSetzen(document.documentElement.dataset.thema || 'dunkel');
$('thema-knopf').addEventListener('click', () => { const t = document.documentElement.dataset.thema==='hell' ? 'dunkel' : 'hell'; themaSetzen(t); ablegen('filmarchiv-thema', t); });

/* ===================== EINSTELLUNGEN-SEITE ===================== */
function zeigeEinst(){ $('tmdb-key').value = tmdbKey; zeigeAbos(); vervollstAnzeigen(); pruefAnzeigen(); offAnzeigen(); notkopienZeigen(); syncAnzeigen(); }
$('key-zeigen').addEventListener('click', () => { const i = $('tmdb-key'), an = i.type==='password'; i.type = an ? 'text' : 'password'; $('key-zeigen').textContent = an ? '🙈' : '👁'; });


if(location.hash==='#titel') history.replaceState(null,'',location.pathname + location.search);
// Einmalig: importierte Netflix-Folgen zu Serien bündeln (vorher Sicherung anlegen)
if(!lade('filmarchiv-aufgeraeumt-v2', false)){
  try { if(liste.length && !localStorage.getItem('filmarchiv-sicherung-vor-v2')) localStorage.setItem('filmarchiv-sicherung-vor-v2', JSON.stringify(liste)); } catch(e){}
  try { aufraeumen(); } catch(e){ console.error(e); }
  ablegen('filmarchiv-aufgeraeumt-v2', true);
}
hinweisSchluessel(); newsPunkt(); profilKnopf(); syncAnzeigen(); zeigeSuche();
if(ghToken) syncJetzt();
setTimeout(()=>neuigkeitenPruefen(false), 4000);
})();
