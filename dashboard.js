'use strict';
/* GotGainz – dashboard. Laskee kaiken data.sarjat / data.liikkeet -taulukoista (app.js lataa ne).
 *
 * Osiot avautuvat vaiheittain sitä mukaa kun dataa kertyy (ks. NAKYVYYS ja 3_Dokumentit/PAATOKSET-JA-JATKO.md):
 *   alkukortti x/5 ............ treenit 1–4 (poistuu 5. treenin jälkeen)
 *   1RM-luku .................. kun liike on kirjattu kerran; käyrä ja muutos kun ≥ 2 treeniä
 *   tämä viikko ............... heti
 *   treenimäärä (4 vk) ........ kun ensimmäisestä treenistä on ≥ 14 pv
 *   lihasryhmät ............... 1. treenistä
 *   vähälle jääneet + suositus  kun treenejä ≥ 5
 *   viikkoputki ............... kun ensimmäisestä treenistä on ≥ 7 pv
 *   ennätykset ................ kun ensimmäinen ennätys on tehty
 */

const DB = (() => {
  const NAKYVYYS = { suositukset: 5, treenimaaraPv: 14, putkiPv: 7 };
  const LYHYT = {
    'Takakyykky': 'Takakyykky', 'Suorin jaloin maastaveto': 'Suorin jaloin maastaveto', 'Bulgarialainen kyykky': 'Bulgarialainen kyykky',
    'Penkkipunnerrus': 'Penkkipunnerrus', 'Pystypunnerrus tangolla': 'Pystypunnerrus (tanko)', 'Pystypunnerrus käsipainoilla': 'Pystypunnerrus (käsipainot)',
  };
  // Pääryhmät, joiden tauko nostetaan esiin (suositus ja oranssi korostus).
  const PAARYHMAT = ['Etureidet', 'Takareidet', 'Selkä', 'Rinta', 'Olkapäät', 'Hauis', 'Ojentajat'];
  // Liikkeet, joiden paino riippuu salin laitteesta: ei ennätyksiä (painot eivät ole vertailukelpoisia).
  const EI_ENNATYKSIA = ['Lantionnosto'];
  const VAHAN_PV = 7;   // pääryhmä on "jäänyt vähälle", kun edellisestä työsarjasta on yli 7 päivää
  const EHDOTUKSET = {
    'Selkä': ['Ylätalja', 'Alatalja', 'Kulmasoutu tangolla'],
    'Takareidet': ['Suorin jaloin maastaveto', 'Takareisilaite', 'Yhden jalan maastaveto kuulalla'],
    'Etureidet': ['Takakyykky', 'Bulgarialainen kyykky', 'Etureisilaite'],
    'Rinta': ['Penkkipunnerrus käsipainoilla', 'Vinopenkki käsipainoilla', 'Penkkipunnerrus'],
    'Olkapäät': ['Pystypunnerrus käsipainoilla', 'Olkapäät 3-suuntaan (vipunostot)', 'Pystypunnerrus tangolla'],
    'Hauis': ['Hauiskääntö käsipainoilla', 'Hauiskääntö laitteessa', 'Hauiskääntö mutkatangolla'],
    'Ojentajat': ['Ojentajat taljassa', 'Ojentajat käsipainolla makuulla', 'Kapea penkkipunnerrus'],
    'Keskivartalo': ['Kyljet / vinot vatsat kuulalla', 'Kyljet tangolla', 'Keskivartalo / liikkuvuus'],
    'Alaselkä': ['Alaselkä kulmassa', 'Suorin jaloin maastaveto'],
    'Pakarat': ['Lantionnosto', 'Bulgarialainen kyykky', 'Lonkan loitonnus laitteessa'],
    'Lonkan loitontajat': ['Lonkan loitonnus laitteessa'],
    'Lonkan lähentäjät': ['Lonkan lähennys laitteessa'],
  };
  const KUUT = ['tammi', 'helmi', 'maalis', 'huhti', 'touko', 'kesä', 'heinä', 'elo', 'syys', 'loka', 'marras', 'joulu'];
  const VKPV = ['ma', 'ti', 'ke', 'to', 'pe', 'la', 'su'];

  let ryhma = null;   // lihasryhmälistasta napautettu ryhmä (näyttää liike-ehdotukset)

  /* ---------- apurit ---------- */
  const e = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const n1 = x => (Math.round(x * 10) / 10).toLocaleString('fi-FI');
  const kg = x => (Math.round(x * 4) / 4).toLocaleString('fi-FI');
  const kgP = x => (Math.round(x * 2) / 2).toLocaleString('fi-FI');   // 1RM-luvut puolen kilon tarkkuudella
  const ms = iso => { const [y, m, d] = iso.split('-').map(Number); return Date.UTC(y, m - 1, d); };
  const pv = (a, b) => Math.round((ms(b) - ms(a)) / 864e5);
  const lisaaPv = (iso, n) => new Date(ms(iso) + n * 864e5).toISOString().slice(0, 10);
  const dm = iso => { const [, m, d] = iso.split('-'); return `${+d}.${+m}.`; };
  const maanantai = iso => lisaaPv(iso, -((new Date(ms(iso)).getUTCDay() + 6) % 7));
  const malli = liike => (data.liikkeet.find(l => l.liike === liike) || {});
  const paaliikkeet = () => (typeof PAALIIKKEET !== 'undefined' ? PAALIIKKEET : Object.keys(LYHYT));

  /* ---------- perusjoukot ---------- */
  function laske() {
    const tanaan = new Date().toLocaleDateString('sv-SE');
    const S = data.sarjat.filter(s => s.pvm && s.pvm <= tanaan);
    const huippu = new Map();
    for (const s of S) if (!s.lampo && s.paino != null) {
      const k = s.pvm + '|' + s.liike;
      huippu.set(k, Math.max(huippu.get(k) ?? -1, s.paino));
    }
    // Työsarja: ei lämmittely, ≥ 2 toistoa, ≥ 85 % saman liikkeen päivän raskaimmasta painosta.
    const tyo = s => !s.lampo && s.toistot >= 2 && s.paino != null && s.paino >= 0.85 * (huippu.get(s.pvm + '|' + s.liike) ?? 0);
    // Laskennallinen 1RM (Epley), 1–12 toistoa, ei lämmittely / epäonnistunut / autettu.
    const e1 = s => (!s.lampo && !s.epaonn && !s.autettu && s.paino > 0 && s.toistot >= 1 && s.toistot <= 12) ? s.paino * (1 + s.toistot / 30) : null;
    const paivat = [...new Set(S.map(s => s.pvm))].sort();
    const N = paivat.length;
    const ekaPv = N ? pv(paivat[0], tanaan) : 0;   // päiviä ensimmäisestä treenistä
    return { tanaan, S, tyo, e1, paivat, N, ekaPv };
  }

  // Liikkeen treenit: paras laskennallinen 1RM per päivä ja sarja, josta se tuli.
  function sessiot(L, liike) {
    const m = new Map();
    for (const s of L.S) if (s.liike === liike) {
      const v = L.e1(s); if (v == null) continue;
      const o = m.get(s.pvm);
      if (!o || v > o.e1) m.set(s.pvm, { pvm: s.pvm, e1: v, sarja: s });
    }
    return [...m.values()].sort((a, b) => a.pvm < b.pvm ? -1 : 1);
  }

  // Ennätys = treeni, jonka paras laskennallinen 1RM ylittää kaikki saman liikkeen aiemmat treenit.
  // Ensimmäinen kerta ei ole ennätys (siitä tulee lähtötaso).
  function ennatykset(L) {
    const liikkeet = [...new Set(L.S.map(s => s.liike))].filter(l => !EI_ENNATYKSIA.includes(l));
    const out = [];
    for (const l of liikkeet) {
      let max = null;
      for (const s of sessiot(L, l)) {
        if (max != null && s.e1 > max + 0.01) out.push({ ...s, liike: l });
        if (max == null || s.e1 > max) max = s.e1;
      }
    }
    return out.sort((a, b) => a.pvm < b.pvm ? 1 : -1);
  }

  // Viikkoputki: peräkkäiset viikot (ma–su), joilla ≥ 2 treeniä. Kesken oleva viikko ei katkaise putkea.
  function viikkoputki(L) {
    const lkm = new Map();
    for (const p of L.paivat) { const k = maanantai(p); lkm.set(k, (lkm.get(k) || 0) + 1); }
    let vko = maanantai(L.tanaan), putki = 0;
    if ((lkm.get(vko) || 0) >= 2) putki++;
    vko = lisaaPv(vko, -7);
    while ((lkm.get(vko) || 0) >= 2) { putki++; vko = lisaaPv(vko, -7); }
    return putki;
  }

  /* ---------- lihasryhmät ---------- */
  function ryhmat(L) {
    const raja28 = lisaaPv(L.tanaan, -28);
    const r = new Map();
    for (const s of L.S) {
      if (!L.tyo(s)) continue;
      const g = malli(s.liike).ryhma || 'Muu';
      if (g === 'Muu') continue;
      if (!r.has(g)) r.set(g, { nimi: g, n28: 0, viim: s.pvm });
      const o = r.get(g);
      if (s.pvm > raja28) o.n28++;
      if (s.pvm > o.viim) o.viim = s.pvm;
    }
    let lista = [...r.values()].map(o => ({ ...o, pv: pv(o.viim, L.tanaan), koskaan: false }));
    if (L.N >= NAKYVYYS.suositukset)
      for (const g of PAARYHMAT) if (!r.has(g)) lista.push({ nimi: g, n28: 0, viim: null, pv: null, koskaan: true });
    lista = lista.map(o => ({ ...o, vahan: L.N >= NAKYVYYS.suositukset && PAARYHMAT.includes(o.nimi) && (o.koskaan || o.pv > VAHAN_PV) }));
    return lista.sort((a, b) => b.n28 - a.n28 || (a.pv ?? 999) - (b.pv ?? 999));
  }

  // Ryhmän useimmin tehty liike (12 kk) – ehdotetaan ensin tuttua liikettä.
  function useinTehty(L, g) {
    const raja = lisaaPv(L.tanaan, -365), c = new Map();
    for (const s of L.S) if (s.pvm > raja && L.tyo(s) && malli(s.liike).ryhma === g) c.set(s.liike, (c.get(s.liike) || 0) + 1);
    return [...c].sort((a, b) => b[1] - a[1]).map(x => x[0])[0];
  }

  /* ---------- osiot ---------- */
  function alkukortti(L) {
    if (L.N >= NAKYVYYS.suositukset) return '';
    const jaljella = NAKYVYYS.suositukset - L.N;
    const ots = L.N === 0
      ? 'Tervetuloa! Kirjaa ensimmäinen treeni, niin seuranta alkaa.'
      : `${L.N} ${L.N === 1 ? 'treeni' : 'treeniä'} kirjattu. Vielä ${jaljella}, niin saat ensimmäiset suositukset.`;
    const askeleet = Array.from({ length: NAKYVYYS.suositukset }, (_, i) => `<i class="${i < L.N ? 'tehty' : ''}"></i>`).join('');
    return `<div class="kortti alku">
      <div class="yla">Alku käynnissä</div>
      <div class="ots">${ots}</div>
      <div class="askeleet" role="img" aria-label="${L.N} / ${NAKYVYYS.suositukset} treeniä">${askeleet}</div>
      <div class="ala"><span>${L.N}/${NAKYVYYS.suositukset} treeniä</span><span>Suositukset avautuvat</span></div>
    </div>`;
  }

  function tiilet(L, E) {
    if (!L.N) return '';
    const t = [];
    const tiili = (arvo, teksti, luokka = '') => `<div class="kortti tiili"><b class="iso-luku ${luokka}">${arvo}</b><span class="pieni">${teksti}</span></div>`;
    if (L.ekaPv >= NAKYVYYS.putkiPv) t.push(tiili(`${viikkoputki(L)} vk`, 'viikon putki, ≥ 2 treeniä / vko', 'acc'));
    const kk = L.tanaan.slice(0, 7);
    t.push(tiili(L.paivat.filter(p => p.startsWith(kk)).length, 'treeniä tässä kuussa'));
    if (E.length) t.push(tiili(E.filter(x => x.pvm > lisaaPv(L.tanaan, -30)).length, 'uutta ennätystä 30 pv'));
    return `<div class="${t.length === 3 ? 'kolme' : t.length === 2 ? 'kaksi' : ''}">${t.join('')}</div>`;
  }

  function viikko(L) {
    const ma = maanantai(L.tanaan);
    const tehdyt = new Set(L.paivat);
    let lkm = 0;
    const solut = VKPV.map((nimi, i) => {
      const p = lisaaPv(ma, i), tehty = tehdyt.has(p);
      if (tehty) lkm++;
      return `<span><i class="${tehty ? 'tehty' : ''}${p === L.tanaan ? ' tanaan' : ''}"></i>${nimi}</span>`;
    }).join('');
    return `<div class="kortti">
      <div class="rivi-ots"><b>Tämä viikko</b><span class="mut">${lkm} ${lkm === 1 ? 'treeni' : 'treeniä'}</span></div>
      <div class="viikko" role="img" aria-label="Tämän viikon treenipäivät: ${lkm}" style="margin-top:10px">${solut}</div>
    </div>`;
  }

  function treenimaara(L) {
    if (!L.N) return '';
    if (L.ekaPv < NAKYVYYS.treenimaaraPv)
      return `<h2>Treenimäärä</h2><div class="kortti pieni">Liukuvan 4 viikon käyrä tulee näkyviin ${dm(lisaaPv(L.paivat[0], NAKYVYYS.treenimaaraPv))}, kun dataa on kahdelta viikolta.</div>`;
    const W = Math.min(52, Math.floor(L.ekaPv / 7));
    const pisteet = [];
    for (let i = W; i >= 0; i--) {
      const loppu = lisaaPv(L.tanaan, -7 * i), alku = lisaaPv(loppu, -28);
      pisteet.push({ loppu, n: L.paivat.filter(p => p > alku && p <= loppu).length });
    }
    const ikkuna = Math.min(91, L.ekaPv + 1);
    const ka = L.paivat.filter(p => p > lisaaPv(L.tanaan, -ikkuna)).length / ikkuna * 28;
    const kaNimi = ikkuna >= 91 ? '3 kk ka.' : 'ka.';
    const ymax = Math.max(8, Math.ceil(Math.max(...pisteet.map(p => p.n)) / 2) * 2);
    const X0 = 26, X1 = 336, Y0 = 10, Y1 = 100;
    const x = i => X0 + i * (X1 - X0) / (pisteet.length - 1);
    const y = v => Y1 - v / ymax * (Y1 - Y0);
    const viiva = pisteet.map((p, i) => `${x(i).toFixed(1)},${y(p.n).toFixed(1)}`).join(' ');
    let ruudukko = '';
    for (let v = 0; v <= ymax; v += 2) ruudukko += `<line x1="${X0 - 2}" y1="${y(v)}" x2="340" y2="${y(v)}" stroke="${v ? '#262A30' : '#3A3F47'}"/><text x="16" y="${y(v) + 4}" text-anchor="end" font-size="11" fill="#9097A3">${v}</text>`;
    let kuut = '';
    pisteet.forEach((p, i) => {
      const k = +p.loppu.slice(5, 7) - 1;
      if (+p.loppu.slice(8) <= 7 && (W <= 26 || k % 3 === 0)) kuut += `<text x="${x(i).toFixed(0)}" y="120" text-anchor="${x(i) > 318 ? 'end' : 'middle'}" font-size="11" fill="#9097A3">${KUUT[k]}</text>`;
    });
    const xa = x(Math.max(0, pisteet.length - 1 - Math.round(ikkuna / 7))), ya = y(ka);
    const nyt = pisteet[pisteet.length - 1].n;
    const viim = L.paivat[L.paivat.length - 1];
    return `<h2>Treenimäärä <span class="mut">treeniä / 4 vk, liukuva</span></h2>
      <div class="kortti">
      <div class="luvut"><div><span class="mut">Nyt</span><b class="acc">${nyt}</b></div><div><span class="mut">${ikkuna >= 91 ? '3 kk keskiarvo' : 'Keskiarvo'}</span><b>${n1(ka)}</b></div><div><span class="mut">Edellisestä</span><b>${pv(viim, L.tanaan)} pv</b></div></div>
      <svg width="100%" viewBox="0 0 340 128" role="img" aria-label="Liukuva 4 viikon treenimäärä, nyt ${nyt}, keskiarvo ${n1(ka)}">
        ${ruudukko}
        <polygon points="${X0},${Y1} ${viiva} ${X1},${Y1}" fill="#2A2215"/>
        <polyline points="${viiva}" fill="none" stroke="var(--acc)" stroke-width="2.5" stroke-linejoin="round"/>
        <line x1="${xa.toFixed(1)}" y1="${ya.toFixed(1)}" x2="340" y2="${ya.toFixed(1)}" stroke="#B9BEC7" stroke-width="1.5" stroke-dasharray="4 4"/>
        <text x="${Math.max(30, xa - 5).toFixed(1)}" y="${(ya < 24 ? ya + 14 : ya - 5).toFixed(1)}" text-anchor="${xa - 5 < 60 ? 'start' : 'end'}" font-size="11" fill="#B9BEC7">${kaNimi} ${n1(ka)}</text>
        <circle cx="${X1}" cy="${y(nyt).toFixed(1)}" r="4.5" fill="var(--acc)"/>
        ${kuut}
      </svg></div>`;
  }

  // 1RM-taso: paras laskennallinen 1RM liukuvasta 6 viikon ikkunasta (yksi kevyt treeni ei pudota tasoa).
  const TASO_IKKUNA = 42;
  function taso(ss, loppu) {
    const alku = lisaaPv(loppu, -TASO_IKKUNA);
    let m = 0;
    for (const s of ss) if (s.pvm > alku && s.pvm <= loppu && s.e1 > m) m = s.e1;
    return m || null;
  }

  // 1RM-kaavio koko kortin levyisenä: x = päivämäärä (aika-asteikko), y = kg.
  // Piste = treenin paras laskennallinen 1RM, viiva yhdistää treenit. Täytetty piste = ennätys.
  // Näytetään enintään 12 kk; lyhyellä jaksolla x-akselilla päivämäärät, pitkällä kuukaudet.
  function kaavio(L, ss, ennPvm, nimi) {
    const raja = lisaaPv(L.tanaan, -365);
    const pts = ss.filter(s => s.pvm > raja);
    if (pts.length < 2) return '';
    const alku = pts[0].pvm;
    const loppu = pv(alku, L.tanaan) < 14 ? lisaaPv(alku, 14) : L.tanaan;
    const span = Math.max(1, pv(alku, loppu));
    const v = pts.map(s => s.e1);
    let lo = Math.min(...v), hi = Math.max(...v);
    const askel = [1, 2, 2.5, 5, 10, 20, 25, 50].find(a => (hi - lo + 4) / a <= 4) || 50;
    lo = Math.floor((lo - 1) / askel) * askel; hi = Math.ceil((hi + 1) / askel) * askel;
    if (hi - lo < 2 * askel) hi = lo + 2 * askel;
    const X0 = 34, X1 = 326, Y0 = 16, Y1 = 104, H = 124;
    const x = iso => X0 + pv(alku, iso) / span * (X1 - X0);
    const y = kgv => Y1 - (kgv - lo) / (hi - lo) * (Y1 - Y0);
    let ruudukko = '';
    for (let k = lo; k <= hi + 0.001; k += askel)
      ruudukko += `<line x1="${X0 - 4}" y1="${y(k).toFixed(1)}" x2="${X1 + 6}" y2="${y(k).toFixed(1)}" stroke="${k === lo ? '#3A3F47' : '#262A30'}"/><text x="${X0 - 8}" y="${(y(k) + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="#9097A3">${kgP(k)}</text>`;
    // x-akselin merkinnät
    let akseli = '';
    const merkki = (iso, teksti, anchor) => {
      const xi = x(iso);
      akseli += `<line x1="${xi.toFixed(1)}" y1="${Y0 - 4}" x2="${xi.toFixed(1)}" y2="${Y1}" stroke="#20242A"/>`
        + `<text x="${xi.toFixed(1)}" y="${H - 4}" text-anchor="${anchor}" font-size="11" fill="#9097A3">${teksti}</text>`;
    };
    if (span <= 150) {
      const n = 4;   // 5 merkintää tasavälein, ensimmäinen ja viimeinen reunoilla
      for (let i = 0; i <= n; i++) merkki(lisaaPv(alku, Math.round(span * i / n)), dm(lisaaPv(alku, Math.round(span * i / n))), i === 0 ? 'start' : i === n ? 'end' : 'middle');
    } else {
      const valit = span > 270 ? 3 : 2;
      let d = new Date(ms(alku)); d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
      for (let i = 0; d.toISOString().slice(0, 10) <= loppu; i++, d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))) {
        const iso = d.toISOString().slice(0, 10);
        if (i % valit === 0 && pv(iso, loppu) > 20) merkki(iso, `${KUUT[d.getUTCMonth()]}`, 'middle');
      }
    }
    const viiva = pts.map(s => `${x(s.pvm).toFixed(1)},${y(s.e1).toFixed(1)}`).join(' ');
    const r = pts.length > 24 ? 2.5 : 3.5;   // tiheässä datassa pienemmät pisteet
    const pisteet = pts.map(s => ennPvm.has(s.pvm)
      ? `<circle cx="${x(s.pvm).toFixed(1)}" cy="${y(s.e1).toFixed(1)}" r="${r + 0.5}" fill="var(--acc)"/>`
      : `<circle cx="${x(s.pvm).toFixed(1)}" cy="${y(s.e1).toFixed(1)}" r="${r}" fill="#1e2127" stroke="var(--acc)" stroke-width="${r > 3 ? 2 : 1.5}"/>`).join('');
    const viim = pts[pts.length - 1];
    const maxP = pts.reduce((m, s) => s.e1 > m.e1 ? s : m, pts[0]);
    const tarra = (s, teksti) => {
      const xi = x(s.pvm), yi = y(s.e1);
      const anchor = xi > X1 - 30 ? 'end' : xi < X0 + 30 ? 'start' : 'middle';
      return `<text x="${(anchor === 'end' ? xi + 4 : anchor === 'start' ? xi - 4 : xi).toFixed(1)}" y="${(yi - 9).toFixed(1)}" text-anchor="${anchor}" font-size="12" font-weight="700" fill="#E9EAEC">${teksti}</text>`;
    };
    const tarrat = tarra(viim, kgP(viim.e1)) + (maxP !== viim && maxP.e1 > viim.e1 + 0.5 && Math.abs(x(maxP.pvm) - x(viim.pvm)) > 30 ? tarra(maxP, kgP(maxP.e1)) : '');
    return `<svg width="100%" viewBox="0 0 340 ${H}" role="img" aria-label="${e(nimi)}: laskennallinen 1RM treeneittäin ${dm(alku)}–${dm(loppu)}, viimeisin ${kgP(viim.e1)} kg">
      ${ruudukko}${akseli}
      <polyline points="${viiva}" fill="none" stroke="var(--acc)" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>
      ${pisteet}${tarrat}
    </svg>`;
  }

  function todellinen(L, liike) {
    const paiv = new Map();
    for (const s of L.S) if (s.liike === liike && !s.lampo && !s.epaonn && !s.autettu && s.paino > 0) {
      if (!paiv.has(s.pvm)) paiv.set(s.pvm, []); paiv.get(s.pvm).push(s);
    }
    let tod = 0;
    for (const ss of paiv.values()) {
      const multi = Math.max(0, ...ss.filter(s => s.toistot >= 2).map(s => s.paino));
      for (const s of ss) if (s.toistot === 1 && s.paino > multi) tod = Math.max(tod, s.paino);
    }
    return tod;
  }

  function liikekortti(L, liike, E) {
    const nimi = LYHYT[liike] || liike;
    const ss = sessiot(L, liike);
    if (!ss.length) return `<div class="kortti liike tyhja"><div><span class="nimi">${e(nimi)}</span><span class="mut">Ei vielä kirjauksia</span></div></div>`;
    const tod = todellinen(L, liike);
    const todTxt = tod ? `<span class="pieni">Todellinen 1RM ${kg(tod)} kg</span>` : '';
    if (ss.length === 1) {
      return `<div class="kortti liike"><div><span class="nimi">${e(nimi)}</span><b class="iso-luku">${kgP(ss[0].e1)} kg</b>
        <span class="muutos mut">lähtötaso · ensimmäinen mittaus ${dm(ss[0].pvm)}</span>${todTxt}</div></div>`;
    }
    const nyt = taso(ss, L.tanaan);
    const viim = ss[ss.length - 1];
    const arvo = nyt ?? viim.e1;
    let vert = taso(ss, lisaaPv(L.tanaan, -TASO_IKKUNA)), selite = '6 viikossa';
    if (vert == null || ss[0].pvm > lisaaPv(L.tanaan, -TASO_IKKUNA)) { vert = ss[0].e1; selite = `aloituksesta (${dm(ss[0].pvm)})`; }
    const mu = Math.round((arvo - vert) * 2) / 2;
    const ennPvm = new Set(E.filter(x => x.liike === liike).map(x => x.pvm));
    const uusi = ennPvm.has(viim.pvm) && pv(viim.pvm, L.tanaan) <= 14;
    const muLuku = !nyt ? '–' : `${mu > 0 ? '+' : ''}${kgP(mu)}`;
    const muLuokka = !nyt || mu === 0 ? '' : mu > 0 ? 'hyva' : 'huono';
    return `<div class="kortti">
        <div class="rivi-ots"><b>${e(nimi)}${uusi ? '<span class="ennatys">Uusi ennätys</span>' : ''}</b><span class="mut">${ss.length} treeniä</span></div>
        <div class="luvut" style="margin-top:8px">
          <div><span class="mut">Taso nyt</span><b>${kgP(arvo)}</b></div>
          <div><span class="mut">Muutos ${selite === '6 viikossa' ? '6 vk' : 'alusta'}</span><b class="${muLuokka}">${muLuku}</b></div>
          <div><span class="mut">Todellinen 1RM</span><b>${tod ? kg(tod) : '–'}</b></div>
        </div>
        ${kaavio(L, ss, ennPvm, nimi)}
        ${!nyt ? `<p class="pieni" style="margin:4px 0 0">Viimeksi ${dm(viim.pvm)} – yli 6 viikkoa sitten.</p>` : ''}
      </div>`;
  }

  function lihasryhmat(L, R) {
    if (!R.length) return '';
    const auki = L.N >= NAKYVYYS.suositukset;
    const max = Math.max(4, ...R.map(g => g.n28));
    const rivit = R.map(g => {
      const arvo = g.vahan ? (g.koskaan ? 'ei vielä' : `${g.pv} pv`) : String(g.n28);
      const palkki = `<span style="width:${g.n28 ? Math.max(4, g.n28 / max * 100) : 0}%;background:${g.vahan ? 'var(--acc)' : '#B9BEC7'}"></span>`;
      const sisalto = `<span>${e(g.nimi)}</span><span class="palkki">${palkki}</span><span class="arvo">${arvo}</span>`;
      return auki
        ? `<button class="ryhma${g.vahan ? ' vahan' : ''}${ryhma === g.nimi ? ' valittu' : ''}" data-ryhma="${e(g.nimi)}">${sisalto}</button>`
        : `<div class="ryhma">${sisalto}</div>`;
    }).join('');
    let paneeli = '';
    if (auki && ryhma) {
      const tutut = useinTehty(L, ryhma);
      const lista = [...new Set([tutut, ...(EHDOTUKSET[ryhma] || [])].filter(Boolean))].slice(0, 4).map(l => {
        const viim = L.S.filter(s => s.liike === l).reduce((m, s) => s.pvm > m ? s.pvm : m, '');
        return `${e(l)} <span class="${viim ? 'mut' : 'acc'}">· ${viim ? 'viimeksi ' + dm(viim) : 'uusi liike'}</span>`;
      });
      paneeli = `<div class="kortti ehdotus"><b>${e(ryhma)}: liike-ehdotuksia</b><br>${lista.join('<br>') || '<span class="mut">Ei ehdotuksia tälle ryhmälle.</span>'}</div>`;
    }
    const selite = auki ? `Napauta ryhmää → liike-ehdotuksia. Oranssi = yli ${VAHAN_PV} pv edellisestä.` : `Vähälle jääneet korostetaan ${NAKYVYYS.suositukset} treenin jälkeen.`;
    return `<h2>Lihasryhmät <span class="mut">työsarjat 28 pv</span></h2>
      <p class="mut selite">${selite}</p>
      <div class="kortti ryhmat">${rivit}</div>${paneeli}`;
  }

  function suositus(L, R) {
    if (L.N < NAKYVYYS.suositukset) return '';
    const paa = R.filter(g => PAARYHMAT.includes(g.nimi));
    const kohde = paa.filter(g => g.vahan).sort((a, b) => (b.koskaan - a.koskaan) || (b.pv - a.pv)).slice(0, 2);
    if (!kohde.length) {
      const vahiten = [...paa].sort((a, b) => a.n28 - b.n28)[0];
      return `<div class="valmentaja"><div class="yla">Suositus seuraavaan treeniin</div>
        <div class="ots">Kaikki pääryhmät treenattu viikon sisällä – hyvä tasapaino.</div>
        ${vahiten ? `<div class="pieni">Vähiten työsarjoja 4 viikossa: ${e(vahiten.nimi.toLowerCase())} (${vahiten.n28}).</div>` : ''}</div>`;
    }
    const nimet = kohde.map(g => g.nimi.toLowerCase());
    const ots = `${nimet[0][0].toUpperCase() + nimet[0].slice(1)}${nimet[1] ? ' ja ' + nimet[1] : ''} ${nimet[1] ? 'ovat' : 'on'} jääneet vähälle.`;
    const tiedot = kohde.map(g => `${e(g.nimi)}: ${g.koskaan ? 'ei vielä tehty' : `viimeksi ${g.pv} pv sitten`}`).join(' · ');
    const chipit = [...new Set(kohde.flatMap(g => [useinTehty(L, g.nimi), ...(EHDOTUKSET[g.nimi] || [])].filter(Boolean).slice(0, 2)))].slice(0, 4);
    return `<div class="valmentaja"><div class="yla">Suositus seuraavaan treeniin</div>
      <div class="ots">${e(ots)}</div>
      <div class="pieni">${tiedot}</div>
      <div class="chipit">${chipit.map(c => `<span class="chip">${e(c)}</span>`).join('')}</div></div>`;
  }

  function ennatyslista(E) {
    if (!E.length) return '';
    return `<h2>Viimeisimmät ennätykset <span class="mut">laskennallinen 1RM</span></h2>
      <div class="kortti ennatykset">${E.slice(0, 3).map(x =>
        `<div><span>${e(x.liike)} ${x.sarja.toistot} × ${kg(x.sarja.paino)} kg</span><span class="mut">${dm(x.pvm)}</span></div>`).join('')}</div>`;
  }

  /* ---------- piirto ---------- */
  function piirra() {
    const juuri = document.querySelector('#dashboard');
    if (!juuri || juuri.hidden) return;
    if (typeof ladattu !== 'undefined' && !ladattu) { juuri.innerHTML = '<p class="mut">Ladataan dataa…</p>'; return; }
    const L = laske(), R = ryhmat(L), E = ennatykset(L);
    if (ryhma && !R.some(g => g.nimi === ryhma)) ryhma = null;
    const viimPvm = L.paivat[L.paivat.length - 1];
    juuri.innerHTML = `
      <p class="mut paivitetty">${viimPvm ? `Data ${dm(viimPvm)}${viimPvm.slice(0, 4)} asti · ${L.S.length} sarjaa` : 'Ei vielä kirjauksia'}</p>
      ${alkukortti(L)}
      ${tiilet(L, E)}
      ${viikko(L)}
      ${treenimaara(L)}
      <h2>1RM-kehitys <span class="mut">laskennallinen, kg</span></h2>
      ${paaliikkeet().map(l => liikekortti(L, l, E)).join('')}
      ${lihasryhmat(L, R)}
      ${suositus(L, R)}
      ${ennatyslista(E)}
      <div class="rivi"><button class="paa" id="db-kirjaa">Kirjaa treeni</button></div>
      <details class="selitys"><summary>Miten luvut lasketaan</summary>
        <p><b>Laskennallinen 1RM</b> (Epley) = paino × (1 + toistot / 30). Mukana sarjat 1–12 toistoa, ei lämmittely-, epäonnistuneita eikä autettuja sarjoja. Käsipainoissa paino on yhden käden paino.</p>
        <p><b>Taso</b> = paras laskennallinen 1RM viimeisen 6 viikon ajalta. Yksi kevyempi treeni ei siksi pudota lukua. Muutos verrataan tasoon 6 viikkoa sitten, tai ensimmäiseen kertaan, jos liikettä on tehty alle 6 viikkoa.</p>
        <p><b>1RM-kaavio</b> = jokaisen treenin paras laskennallinen 1RM päivämäärän mukaan (enintään 12 kk). Täytetty piste = ennätys, luku = viimeisin (ja paras, jos se on suurempi). "Muutos 6 vk" verrataan tasoon 6 viikkoa sitten, "Muutos alusta" ensimmäiseen kertaan.</p>
        <p><b>Ennätys</b> = treeni, jonka paras laskennallinen 1RM on suurempi kuin missään saman liikkeen aiemmassa treenissä. Ensimmäinen kerta on lähtötaso, ei ennätys.</p>
        <p><b>Todellinen 1RM</b> = onnistunut yhden toiston sarja, joka on raskaampi kuin saman päivän monitoistoiset sarjat.</p>
        <p><b>Työsarja</b> = ei lämmittely, vähintään 2 toistoa ja vähintään 85 % saman liikkeen päivän raskaimmasta painosta.</p>
        <p><b>Treenimäärä</b> = treenipäivien määrä edeltävien 28 päivän aikana, laskettuna viikoittain.</p>
        <p><b>Viikkoputki</b> = peräkkäiset viikot (ma–su), joilla vähintään 2 treeniä. Kesken oleva viikko ei katkaise putkea.</p>
        <p><b>Lihasryhmät</b> = työsarjojen määrä 28 päivän ajalta liikkeen päälihasryhmän mukaan (Liikkeet-välilehti). ${NAKYVYYS.suositukset} treenin jälkeen pääryhmä korostetaan, kun edellisestä työsarjasta on yli ${VAHAN_PV} päivää.</p>
      </details>`;
    const k = juuri.querySelector('#db-kirjaa');
    if (k) k.onclick = () => (typeof nayta === 'function' ? nayta('kirjaa') : null);
    juuri.querySelectorAll('[data-ryhma]').forEach(b => b.onclick = () => {
      ryhma = ryhma === b.dataset.ryhma ? null : b.dataset.ryhma; piirra();
      const p = juuri.querySelector('.ehdotus'); if (p) p.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  }

  return { piirra };
})();
