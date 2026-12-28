(function (global) {
  "use strict";

  const { escapeHtml, formatShortDate, ballsToOvers } = global.StatsCore;

  function renderFormChart(container, series, onSelectMatch) {
    if (!series || series.length === 0) {
      container.innerHTML = `<div class="section-sub" style="padding:2rem 0;text-align:center;">No bowling spells in this filter yet.</div>`;
      return;
    }

    const w = 620;
    const h = 215;
    const padL = 34;
    const padR = 38;
    const padT = 18;
    const padB = 42;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;

    const maxWkts = Math.max(3, ...series.map((d) => Number(d.wickets || 0)));
    const econs = series.map((d) => d.economy).filter((v) => v !== null && v !== undefined);
    const maxEcon = Math.max(8, Math.ceil((econs.length ? Math.max(...econs) : 6) / 2) * 2);

    const stepX = plotW / series.length;
    const barW = Math.min(34, Math.max(12, stepX * 0.56));

    // Horizontal grid lines for wickets
    let gridSvg = "";
    for (let i = 0; i <= maxWkts; i++) {
      const y = padT + plotH - (i / maxWkts) * plotH;
      gridSvg += `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${w - padR}" y2="${y.toFixed(1)}" stroke="rgba(148,163,184,0.14)" stroke-dasharray="${i === 0 ? "" : "3 4"}" />`;
      gridSvg += `<text x="${padL - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="#94a3b8" font-size="10">${i}</text>`;
    }

    // Right axis ticks for economy
    for (let e = 0; e <= maxEcon; e += 2) {
      const y = padT + plotH - (e / maxEcon) * plotH;
      if (e % 4 === 0 || e === maxEcon) {
        gridSvg += `<text x="${w - padR + 8}" y="${(y + 4).toFixed(1)}" text-anchor="start" fill="#38bdf8" font-size="10">${e}</text>`;
      }
    }

    const linePts = [];
    let barsSvg = "";
    let dotsSvg = "";
    let labelsSvg = "";

    series.forEach((d, idx) => {
      const cx = padL + stepX * idx + stepX / 2;
      const wktVal = Number(d.wickets || 0);
      const barH = (wktVal / maxWkts) * plotH;
      const by = padT + plotH - barH;
      const fill = d.highlight_tag === "best_spell" ? "#fde047" : d.wickets >= 3 ? "#facc15" : "rgba(253,224,71,0.72)";
      const tip = `${formatShortDate(d.date)} · ${d.opponent} | ${d.balls_bowled ? `${wktVal}/${d.runs_conceded} (${ballsToOvers(d.balls_bowled)}, econ ${d.economy})` : "Did not bowl"}`;

      barsSvg += `
        <g class="chart-bar-hit" data-uid="${escapeHtml(d.uid)}" data-tip="${escapeHtml(tip)}" tabindex="0" role="button" aria-label="${escapeHtml(tip)}">
          <rect x="${(cx - stepX / 2).toFixed(1)}" y="${padT}" width="${stepX.toFixed(1)}" height="${plotH}" fill="transparent"/>
          <rect x="${(cx - barW / 2).toFixed(1)}" y="${by.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(2, barH).toFixed(1)}" rx="4" fill="${fill}" opacity="${d.balls_bowled ? 1 : 0.2}"/>
          ${d.balls_bowled && wktVal > 0 ? `<text x="${cx.toFixed(1)}" y="${(by - 5).toFixed(1)}" text-anchor="middle" fill="#fde047" font-size="10" font-weight="700">${wktVal}w</text>` : ""}
        </g>
      `;

      if (d.economy !== null && d.economy !== undefined) {
        const ey = padT + plotH - (Math.min(d.economy, maxEcon) / maxEcon) * plotH;
        linePts.push(`${cx.toFixed(1)},${ey.toFixed(1)}`);
        dotsSvg += `<circle cx="${cx.toFixed(1)}" cy="${ey.toFixed(1)}" r="3.6" fill="#0f172a" stroke="#38bdf8" stroke-width="2"/>`;
      }

      const shortLbl = d.date.slice(5);
      labelsSvg += `<text x="${cx.toFixed(1)}" y="${h - 22}" text-anchor="middle" fill="#94a3b8" font-size="9.5">${escapeHtml(shortLbl)}</text>`;
    });

    const lineSvg = linePts.length > 1
      ? `<polyline points="${linePts.join(" ")}" fill="none" stroke="#38bdf8" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>`
      : "";

    container.innerHTML = `
      <svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Recent wickets and economy chart">
        ${gridSvg}
        ${barsSvg}
        ${lineSvg}
        ${dotsSvg}
        ${labelsSvg}
        <text x="${padL}" y="${h - 5}" fill="#fde047" font-size="9.5" font-weight="600">■ Wickets (left axis)</text>
        <text x="${padL + 128}" y="${h - 5}" fill="#38bdf8" font-size="9.5" font-weight="600">● Economy (right axis)</text>
      </svg>
      <div class="chart-tooltip" id="formTooltip"></div>
    `;

    const tooltip = container.querySelector("#formTooltip");
    container.querySelectorAll(".chart-bar-hit").forEach((el) => {
      const showTip = (ev) => {
        tooltip.textContent = el.getAttribute("data-tip") || "";
        const rect = container.getBoundingClientRect();
        const x = (ev.clientX || rect.left + rect.width / 2) - rect.left;
        const y = (ev.clientY || rect.top + 30) - rect.top;
        tooltip.style.left = `${Math.min(Math.max(8, x - 60), Math.max(8, rect.width - 230))}px`;
        tooltip.style.top = `${Math.max(0, y - 38)}px`;
        tooltip.classList.add("visible");
      };
      el.addEventListener("mousemove", showTip);
      el.addEventListener("focus", showTip);
      el.addEventListener("mouseleave", () => tooltip.classList.remove("visible"));
      el.addEventListener("blur", () => tooltip.classList.remove("visible"));
      el.addEventListener("click", () => {
        const uid = el.getAttribute("data-uid");
        if (uid && typeof onSelectMatch === "function") onSelectMatch(uid);
      });
      el.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          const uid = el.getAttribute("data-uid");
          if (uid && typeof onSelectMatch === "function") onSelectMatch(uid);
        }
      });
    });
  }

  function renderEconBuckets(container, buckets, totalSpells) {
    if (!totalSpells) {
      container.innerHTML = `<div class="section-sub" style="padding:1.8rem 0;text-align:center;">No spells bowled in this filter yet.</div>`;
      return;
    }

    const rows = [
      { label: "< 5.00", count: buckets.under_5, color: "#34d399" },
      { label: "5.0–6.49", count: buckets.b_5_to_6_5, color: "#fde047" },
      { label: "6.5–7.99", count: buckets.b_6_5_to_8, color: "#fbbf24" },
      { label: "8.00+", count: buckets.over_8, color: "#fb7185" },
    ];
    const maxCnt = Math.max(1, ...rows.map((r) => r.count));

    container.innerHTML = `<div class="bucket-list">${rows
      .map((r) => {
        const pct = Math.round((r.count / totalSpells) * 100);
        const barW = Math.round((r.count / maxCnt) * 100);
        return `
          <div class="bucket-row">
            <span class="num" style="color:var(--text-soft);font-weight:600;">${escapeHtml(r.label)}</span>
            <div class="bucket-track">
              <div class="bucket-fill" style="width:${r.count ? Math.max(6, barW) : 0}%;background:${r.color};"></div>
            </div>
            <span class="bucket-count num">${r.count} <span style="color:var(--text-muted);font-weight:400;">(${pct}%)</span></span>
          </div>
        `;
      })
      .join("")}</div>
      <div class="kpi-detail" style="margin-top:0.85rem;">Shows spell-by-spell control across ${totalSpells} recorded bowling spell${totalSpells === 1 ? "" : "s"}.</div>`;
  }

  function renderCumulativeChart(container, series) {
    if (!series || series.length === 0) {
      container.innerHTML = `<div class="section-sub" style="padding:1.5rem 0;text-align:center;">No career progression points in this filter yet.</div>`;
      return;
    }

    const w = 960;
    const h = 165;
    const padL = 36;
    const padR = 24;
    const padT = 18;
    const padB = 28;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;

    const maxW = Math.max(4, ...series.map((d) => Number(d.total_wickets || 0)));
    const xFor = (i) =>
      series.length === 1 ? padL + plotW / 2 : padL + (i / (series.length - 1)) * plotW;
    const yFor = (val) => padT + plotH - (val / maxW) * plotH;

    let grid = "";
    const steps = Math.min(4, maxW);
    for (let s = 0; s <= steps; s++) {
      const val = Math.round((s / steps) * maxW);
      const y = yFor(val);
      grid += `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${w - padR}" y2="${y.toFixed(1)}" stroke="rgba(148,163,184,0.12)" stroke-dasharray="${s === 0 ? "" : "3 4"}"/>`;
      grid += `<text x="${padL - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="#94a3b8" font-size="10">${val}</text>`;
    }

    const pts = series.map((d, i) => `${xFor(i).toFixed(1)},${yFor(d.total_wickets).toFixed(1)}`);
    const areaPts = `${padL},${padT + plotH} ${pts.join(" ")} ${xFor(series.length - 1).toFixed(1)},${padT + plotH}`;

    const dots = series
      .map((d, i) => {
        const cx = xFor(i).toFixed(1);
        const cy = yFor(d.total_wickets).toFixed(1);
        const isMile = d.highlight_tag === "milestone" || d.highlight_tag === "best_spell";
        const r = isMile ? 5 : 3;
        const fill = isMile ? "#fde047" : "#f8fafc";
        return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${fill}" stroke="#0f172a" stroke-width="1.8">
          <title>${escapeHtml(formatShortDate(d.date))} vs ${escapeHtml(d.opponent)} · ${d.total_wickets} total wkts</title>
        </circle>`;
      })
      .join("");

    const firstLbl = formatShortDate(series[0].date);
    const lastLbl = formatShortDate(series[series.length - 1].date);

    container.innerHTML = `
      <svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Cumulative wickets progression">
        <defs>
          <linearGradient id="wktsGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#fde047" stop-opacity="0.28"/>
            <stop offset="100%" stop-color="#fde047" stop-opacity="0.01"/>
          </linearGradient>
        </defs>
        ${grid}
        ${series.length > 1 ? `<polygon points="${areaPts}" fill="url(#wktsGrad)"/>` : ""}
        ${series.length > 1 ? `<polyline points="${pts.join(" ")}" fill="none" stroke="#fde047" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>` : ""}
        ${dots}
        <text x="${padL}" y="${h - 8}" fill="#94a3b8" font-size="10">${escapeHtml(firstLbl)}</text>
        <text x="${w - padR}" y="${h - 8}" text-anchor="end" fill="#94a3b8" font-size="10">${escapeHtml(lastLbl)}</text>
      </svg>
    `;
  }

  global.Charts = {
    renderFormChart,
    renderEconBuckets,
    renderCumulativeChart,
  };
})(window);
