/* Image-space layout; unit is one CSS pixel (or one export reference pixel). */
(function (root) {
  'use strict';
  const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
  function intersects(box, a, b, padding = 0) {
    const left = box.x - box.width / 2 - padding, right = box.x + box.width / 2 + padding;
    const top = box.y - box.height / 2 - padding, bottom = box.y + box.height / 2 + padding;
    const dx = b.x - a.x, dy = b.y - a.y;
    let lo = 0, hi = 1;
    if (Math.abs(dx) < 1e-8) {
      if (a.x < left || a.x > right) return false;
    } else {
      const near = (left - a.x) / dx, far = (right - a.x) / dx;
      lo = Math.max(lo, Math.min(near, far));
      hi = Math.min(hi, Math.max(near, far));
      if (lo > hi) return false;
    }
    if (Math.abs(dy) < 1e-8) return !(a.y < top || a.y > bottom);
    const near = (top - a.y) / dy, far = (bottom - a.y) / dy;
    return !(Math.max(lo, Math.min(near, far)) > Math.min(hi, Math.max(near, far)));
  }
  function leaderEnd(box) {
    return {
      x: clamp(box.anchor.x, box.x - box.width / 2, box.x + box.width / 2),
      y: clamp(box.anchor.y, box.y - box.height / 2, box.y + box.height / 2)
    };
  }
  // Ignore endpoint contact, but penalize leaders crossing other dimensions.
  function crosses(a, b, c, d) {
    const rx=b.x-a.x, ry=b.y-a.y, sx=d.x-c.x, sy=d.y-c.y;
    const det=rx*sy-ry*sx;
    if (Math.abs(det)<1e-8) return false;
    const qx=c.x-a.x,qy=c.y-a.y;
    const t=(qx*sy-qy*sx)/det,u=(qx*ry-qy*rx)/det;
    return t>1e-5 && t<1-1e-5 && u>1e-5 && u<1-1e-5;
  }
  function layout(labels, segments, width, height, unit) {
    const placed = labels.filter(label => label.inline || label.standalone).map(label => ({ ...label, x:clamp(label.anchor.x,label.width/2,width-label.width/2), y:clamp(label.anchor.y,label.height/2,height-label.height/2) })), gap = 5 * unit;
    const leaders = [];
    for (const label of labels.filter(label => !label.inline && !label.standalone)) {
      let best, bestEnd, bestScore = Infinity;
      // Keep the preferred side first; expand only when nearby space is occupied.
      for (let ring = 0; ring < 12; ring++) {
        for (const [nx, ny] of label.above ? [[0,-1],[-1,0],[1,0],[0,1]] : [[0,-1],[0,1],[1,0],[-1,0]]) {
          candidates: for (const shift of [0, -1, 1]) {
            const distance = (nx ? label.width / 2 : label.height / 2) + gap + ring * (label.height + gap);
            const box = { ...label,
              x: clamp(label.anchor.x + nx * distance + (ny ? shift * (label.width / 2 + gap) : 0), label.width / 2 + gap, width - label.width / 2 - gap),
              y: clamp(label.anchor.y + ny * distance + (nx ? shift * (label.height + gap) : 0), label.height / 2 + gap, height - label.height / 2 - gap) };
            let score = Math.hypot(box.x - label.anchor.x, box.y - label.anchor.y) / unit;
            if (label.above && ny !== -1) score += 25;
            // Every remaining penalty is nonnegative. Keep the original tie
            // order by skipping candidates that cannot beat the current best.
            if (score >= bestScore) continue;
            for (const other of placed) {
              const overlapX = (box.width + other.width) / 2 + gap - Math.abs(box.x - other.x);
              const overlapY = (box.height + other.height) / 2 + gap - Math.abs(box.y - other.y);
              if (overlapX > 0 && overlapY > 0) {
                score += 100000 + overlapX * overlapY / (unit * unit);
                if (score >= bestScore) continue candidates;
              }
            }
            for (const [a, b] of segments) {
              if (intersects(box, a, b, 3 * unit)) {
                score += 10000;
                if (score >= bestScore) continue candidates;
              }
            }
            const end = leaderEnd(box);
            for (const [a, b] of segments) {
              if (crosses(label.anchor, end, a, b)) {
                score += 1000;
                if (score >= bestScore) continue candidates;
              }
            }
            for (const other of placed) {
              if (intersects(other, label.anchor, end, 2 * unit)) {
                score += 1000;
                if (score >= bestScore) continue candidates;
              }
            }
            for (const [anchor, previousEnd] of leaders) {
              if (crosses(label.anchor, end, anchor, previousEnd)) {
                score += 1000;
                if (score >= bestScore) continue candidates;
              }
            }
            if (score < bestScore) { best = box; bestEnd = end; bestScore = score; }
          }
        }
        if (bestScore < 1000) break;
      }
      placed.push(best);
      leaders.push([label.anchor, bestEnd]);
    }
    return placed;
  }
  const api = { layout, intersects, crosses };
  if (typeof module !== 'undefined') module.exports = api;
  else root.DimensionLabelLayout = api;
})(globalThis);
