// Builds the date-range PDF report (From → To) from the user's data.
import { Pdf } from './pdf.js';

const SITE = {
  abdomen_upper_right: 'Abdomen upper right', abdomen_upper_left: 'Abdomen upper left',
  abdomen_lower_right: 'Abdomen lower right', abdomen_lower_left: 'Abdomen lower left',
  thigh_right: 'Right thigh', thigh_left: 'Left thigh',
};
const MEAL = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snack: 'Snacks' };
const STATUS = { planned: 'Not logged', done: 'Done', partial: 'Partly done', skipped: 'Skipped' };
const r0 = (n) => Math.round(Number(n) || 0);
const r1 = (n) => (Math.round((Number(n) || 0) * 10) / 10).toString();
const fmt = (s) => new Date(s + 'T12:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
const fmtShort = (s) => new Date(s + 'T12:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short' });
const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

export const SECTIONS = {
  summary: 'Summary',
  weight: 'Weight & body',
  nutrition: 'Daily food, water & steps',
  foods: 'Every food item',
  whoop: 'WHOOP recovery, sleep & strain',
  doses: 'Mounjaro doses',
  workouts: 'Workouts',
};

export async function buildReport({ from, to, sections, profile, api }) {
  const rng = (col) => `${col}=gte.${from}&${col}=lte.${to}`;
  const [food, water, weights, doses, workouts, health, whoop] = await Promise.all([
    api(`food_log?select=*&${rng('day')}&order=day,created_at`),
    api(`water_log?select=day,ml&${rng('day')}`),
    api(`weight_log?select=*&${rng('day')}&order=day`),
    api(`dose_log?select=*&${rng('taken_on')}&order=taken_on`),
    api(`workout?select=*&${rng('day')}&order=day`),
    api(`health_daily?select=*&${rng('day')}&order=day`),
    api(`whoop_daily?select=*&${rng('day')}&order=day`).catch(() => []),
  ]);
  const byKey = (k) => (a, b) => String(a[k]).localeCompare(String(b[k])) || String(a.created_at ?? '').localeCompare(String(b.created_at ?? ''));
  food.sort(byKey('day')); weights.sort(byKey('day')); doses.sort(byKey('taken_on')); workouts.sort(byKey('day')); health.sort(byKey('day')); whoop.sort(byKey('day'));

  // one row per day in the range
  const days = [];
  for (let d = new Date(from + 'T12:00:00'); d <= new Date(to + 'T12:00:00'); d.setDate(d.getDate() + 1)) days.push(d.toLocaleDateString('en-CA'));
  const byDay = Object.fromEntries(days.map((d) => [d, { kcal: 0, p: 0, c: 0, f: 0, items: 0, water: 0, steps: null, active: null }]));
  for (const r of food) if (byDay[r.day]) { const b = byDay[r.day]; b.kcal += +r.kcal || 0; b.p += +r.protein_g || 0; b.c += +r.carbs_g || 0; b.f += +r.fat_g || 0; b.items++; }
  for (const r of water) if (byDay[r.day]) byDay[r.day].water += r.ml;
  for (const r of health) if (byDay[r.day]) { byDay[r.day].steps = r.steps; byDay[r.day].active = r.active_kcal; }
  const logged = days.filter((d) => byDay[d].items > 0);

  const pdf = new Pdf();
  const L = 40, R = pdf.W - 40, CW = R - L;

  // ---- header ----
  pdf.rect(0, 0, pdf.W, 78, '#0f172a');
  pdf.text(L, 36, 'Fit Log report', 20, { bold: true, color: '#ffffff' });
  pdf.text(L, 58, `${fmt(from)}  to  ${fmt(to)}  (${days.length} day${days.length === 1 ? '' : 's'})`, 11, { color: '#cbd5e1' });
  pdf.text(R, 36, profile.name || '', 12, { bold: true, color: '#ffffff', align: 'right' });
  pdf.text(R, 58, `Made ${fmt(new Date().toLocaleDateString('en-CA'))}`, 9, { color: '#94a3b8', align: 'right' });
  pdf.y = 104;

  const heading = (t) => { pdf.need(60); pdf.y += 8; pdf.text(L, pdf.y, t, 13, { bold: true, color: '#0f172a' }); pdf.y += 6; pdf.line(L, pdf.y, R, pdf.y, '#0f172a', 1); pdf.y += 14; };
  const empty = (t) => { pdf.text(L, pdf.y, t, 10, { color: '#6b7280' }); pdf.y += 18; };

  // table: cols = [{ label, w (fraction), align }]; rows = arrays of strings
  function table(cols, rows) {
    const xs = []; let x = L; for (const c of cols) { xs.push(x); x += c.w * CW; }
    const head = () => {
      pdf.rect(L, pdf.y - 11, CW, 16, '#e5e7eb');
      cols.forEach((c, i) => pdf.text(c.align === 'right' ? xs[i] + c.w * CW - 4 : xs[i] + 4, pdf.y, c.label, 8.5, { bold: true, color: '#374151', align: c.align === 'right' ? 'right' : 'left' }));
      pdf.y += 14;
    };
    head();
    rows.forEach((row, ri) => {
      const cells = row.map((v, i) => pdf.wrap(v, 8.5, cols[i].w * CW - 8));
      const h = Math.max(...cells.map((c) => c.length)) * 11 + 4;
      if (pdf.y + h > pdf.H - 50) { pdf.addPage(); head(); }
      if (ri % 2) pdf.rect(L, pdf.y - 10, CW, h, '#f9fafb');
      cells.forEach((lines, i) => lines.forEach((ln, li) => pdf.text(cols[i].align === 'right' ? xs[i] + cols[i].w * CW - 4 : xs[i] + 4, pdf.y + li * 11, ln, 8.5, { align: cols[i].align === 'right' ? 'right' : 'left' })));
      pdf.y += h;
    });
    pdf.y += 8;
  }

  // ---- summary ----
  if (sections.summary) {
    heading('Summary');
    const first = weights[0], last = weights[weights.length - 1];
    const stats = [
      ['Weight', first ? `${r1(first.weight_kg)} -> ${r1(last.weight_kg)} kg (${+last.weight_kg - first.weight_kg <= 0 ? '' : '+'}${r1(last.weight_kg - first.weight_kg)})` : 'No entries'],
      ['Avg calories', logged.length ? `${r0(avg(logged.map((d) => byDay[d].kcal)))} kcal/day (target ${profile.kcal_target}) over ${logged.length} logged day(s)` : 'No food logged'],
      ['Avg protein', logged.length ? `${r0(avg(logged.map((d) => byDay[d].p)))} g/day (target ${profile.protein_target_g})` : '-'],
      ['Avg water', `${r1(avg(days.map((d) => byDay[d].water)) / 1000)} L/day (target ${r1(profile.water_target_ml / 1000)})`],
      ['Avg steps', health.length ? `${r0(avg(health.filter((h) => h.steps != null).map((h) => h.steps)))} /day` : 'No Health sync'],
      ...(whoop.length ? [['WHOOP', `Avg recovery ${r0(avg(whoop.filter((w) => w.recovery_score != null).map((w) => +w.recovery_score)))}%, HRV ${r0(avg(whoop.filter((w) => w.hrv_ms != null).map((w) => +w.hrv_ms)))} ms, sleep ${r1(avg(whoop.filter((w) => w.sleep_hours != null).map((w) => +w.sleep_hours)))} h, strain ${r1(avg(whoop.filter((w) => w.strain != null).map((w) => +w.strain)))}`]] : []),
      ['Workouts', workouts.length ? Object.entries(STATUS).map(([k, v]) => [v, workouts.filter((w) => w.status === k).length]).filter(([, n]) => n).map(([v, n]) => `${n} ${v.toLowerCase()}`).join(', ') : 'None'],
      ['Mounjaro', doses.length ? `${doses.length} dose(s): ${doses.map((d) => `${r1(d.mg)} mg`).join(', ')}` : 'No doses in range'],
    ];
    for (const [k, v] of stats) { pdf.need(16); pdf.text(L, pdf.y, k, 10, { bold: true, color: '#374151' }); pdf.text(L + 110, pdf.y, v, 10); pdf.y += 16; }
    pdf.y += 4;
  }

  // ---- weight ----
  if (sections.weight) {
    heading('Weight & body');
    if (!weights.length) empty('No weight entries in this period.');
    else {
      if (weights.length > 1) {
        pdf.need(150);
        const top = pdf.y, h = 110, ys = weights.map((w) => +w.weight_kg);
        const min = Math.min(...ys) - 0.5, max = Math.max(...ys) + 0.5;
        const t0 = new Date(weights[0].day).getTime(), t1 = Math.max(t0 + 864e5, new Date(weights[weights.length - 1].day).getTime());
        const X = (d) => L + 34 + ((new Date(d).getTime() - t0) / (t1 - t0)) * (CW - 44);
        const Y = (v) => top + h - ((v - min) / (max - min)) * h;
        pdf.line(L + 30, top, L + 30, top + h); pdf.line(L + 30, top + h, R, top + h);
        pdf.text(L + 26, Y(max) + 8, r1(max), 7.5, { align: 'right', color: '#6b7280' });
        pdf.text(L + 26, Y(min), r1(min), 7.5, { align: 'right', color: '#6b7280' });
        if (profile.goal_weight_kg && profile.goal_weight_kg > min && profile.goal_weight_kg < max) pdf.line(L + 30, Y(profile.goal_weight_kg), R, Y(profile.goal_weight_kg), '#16a34a', 0.8);
        pdf.poly(weights.map((w) => [X(w.day), Y(+w.weight_kg)]));
        weights.forEach((w) => pdf.rect(X(w.day) - 1.8, Y(+w.weight_kg) - 1.8, 3.6, 3.6, '#0284c7'));
        pdf.text(L + 34, top + h + 12, fmtShort(weights[0].day), 7.5, { color: '#6b7280' });
        pdf.text(R, top + h + 12, fmtShort(weights[weights.length - 1].day), 7.5, { color: '#6b7280', align: 'right' });
        pdf.y = top + h + 30;
      }
      const v = (x, s = '') => (x == null ? '-' : r1(x) + s);
      table(
        [{ label: 'Date', w: 0.17 }, { label: 'Weight kg', w: 0.11, align: 'right' }, { label: 'Fat %', w: 0.1, align: 'right' }, { label: 'Muscle kg', w: 0.11, align: 'right' },
          { label: 'BMI', w: 0.09, align: 'right' }, { label: 'Visceral', w: 0.1, align: 'right' }, { label: 'Water %', w: 0.1, align: 'right' }, { label: 'BMR', w: 0.09, align: 'right' }, { label: 'Source', w: 0.13 }],
        weights.map((w) => [fmtShort(w.day), v(w.weight_kg), v(w.body_fat_pct), v(w.muscle_kg), v(w.bmi), v(w.visceral_fat), v(w.body_water_pct), w.bmr_kcal == null ? '-' : String(r0(w.bmr_kcal)),
          { manual: 'Manual', cult: 'Cult scale', health: 'Apple Health' }[w.source]]),
      );
    }
  }

  // ---- daily nutrition ----
  if (sections.nutrition) {
    heading('Daily food, water & steps');
    table(
      [{ label: 'Date', w: 0.19 }, { label: 'kcal', w: 0.11, align: 'right' }, { label: 'Protein g', w: 0.12, align: 'right' }, { label: 'Carbs g', w: 0.11, align: 'right' },
        { label: 'Fat g', w: 0.1, align: 'right' }, { label: 'Water L', w: 0.11, align: 'right' }, { label: 'Steps', w: 0.13, align: 'right' }, { label: 'Active kcal', w: 0.13, align: 'right' }],
      days.map((d) => { const b = byDay[d]; return [fmtShort(d), b.items ? String(r0(b.kcal)) : '-', b.items ? String(r0(b.p)) : '-', b.items ? String(r0(b.c)) : '-', b.items ? String(r0(b.f)) : '-',
        b.water ? r1(b.water / 1000) : '-', b.steps != null ? String(b.steps) : '-', b.active != null ? String(r0(b.active)) : '-']; }),
    );
  }

  // ---- every food item ----
  if (sections.foods) {
    heading('Every food item');
    if (!food.length) empty('No food logged in this period.');
    else table(
      [{ label: 'Date', w: 0.15 }, { label: 'Meal', w: 0.12 }, { label: 'Food', w: 0.3 }, { label: 'Amount', w: 0.17 }, { label: 'kcal', w: 0.08, align: 'right' }, { label: 'P', w: 0.06, align: 'right' }, { label: 'C', w: 0.06, align: 'right' }, { label: 'F', w: 0.06, align: 'right' }],
      food.map((r) => [fmtShort(r.day), MEAL[r.meal], r.name, r.qty || '', String(r0(r.kcal)), String(r0(r.protein_g)), String(r0(r.carbs_g)), String(r0(r.fat_g))]),
    );
  }

  // ---- whoop ----
  if (sections.whoop) {
    heading('WHOOP recovery, sleep & strain');
    if (!whoop.length) empty('No WHOOP data in this period.');
    else table(
      [{ label: 'Date', w: 0.15 }, { label: 'Recovery', w: 0.1, align: 'right' }, { label: 'HRV ms', w: 0.09, align: 'right' }, { label: 'RHR', w: 0.07, align: 'right' },
        { label: 'Sleep h', w: 0.09, align: 'right' }, { label: 'Sleep %', w: 0.09, align: 'right' }, { label: 'Strain', w: 0.08, align: 'right' }, { label: 'WHOOP workouts', w: 0.33 }],
      whoop.map((w) => [fmtShort(w.day), w.recovery_score != null ? `${r0(w.recovery_score)}%` : '-', w.hrv_ms != null ? String(r0(w.hrv_ms)) : '-', w.resting_hr != null ? String(r0(w.resting_hr)) : '-',
        w.sleep_hours != null ? r1(w.sleep_hours) : '-', w.sleep_performance_pct != null ? `${r0(w.sleep_performance_pct)}%` : '-', w.strain != null ? r1(w.strain) : '-',
        (w.workouts || []).map((x) => `${x.sport} ${x.minutes}m${x.strain != null ? ` (${r1(x.strain)})` : ''}`).join(', ') || '-']),
    );
  }

  // ---- doses ----
  if (sections.doses) {
    heading('Mounjaro doses');
    if (!doses.length) empty('No doses in this period.');
    else table(
      [{ label: 'Date', w: 0.2 }, { label: 'Dose', w: 0.12, align: 'right' }, { label: 'Injection site', w: 0.3 }, { label: 'Side effects / note', w: 0.38 }],
      doses.map((d) => [fmtShort(d.taken_on), `${r1(d.mg)} mg`, SITE[d.site] || '-', d.side_effects || '']),
    );
  }

  // ---- workouts ----
  if (sections.workouts) {
    heading('Workouts');
    if (!workouts.length) empty('No workouts in this period.');
    for (const w of workouts) {
      pdf.need(50);
      pdf.text(L, pdf.y, `${fmtShort(w.day)} - ${w.focus || 'Workout'}`, 10.5, { bold: true });
      pdf.text(R, pdf.y, `${STATUS[w.status]} · ${w.intensity} · ${w.minutes} min · ${w.location}`, 8.5, { align: 'right', color: '#4b5563' });
      pdf.y += 14;
      const ex = w.plan?.exercises || [];
      const res = w.results || [];
      if (ex.length) table(
        [{ label: 'Exercise', w: 0.34 }, { label: 'Planned', w: 0.26 }, { label: 'Done', w: 0.4 }],
        ex.map((e, i) => {
          const r = res[i];
          const done = !r ? '-' : r.skipped ? 'Skipped' : (r.sets || []).filter((s) => s.done).map((s) => `${s.reps ?? '?'}${s.weight_kg ? ` x ${r1(s.weight_kg)} kg` : ''}`).join(', ') || 'Not done';
          return [e.name, `${e.sets} x ${e.reps}${e.weight_kg ? ` @ ${r1(e.weight_kg)} kg` : ''}`, done];
        }),
      );
      if (w.feedback) { for (const ln of pdf.wrap(`Note: ${w.feedback}`, 9, CW)) { pdf.need(14); pdf.text(L, pdf.y, ln, 9, { color: '#4b5563' }); pdf.y += 12; } pdf.y += 6; }
    }
  }

  return pdf.toBlob();
}
