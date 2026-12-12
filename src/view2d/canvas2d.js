// 2D design view: top-down mm grid of the build plate. Drawing tools are added in 0.2.
export function createCanvas2D(canvas, plate) {
  const ctx = canvas.getContext('2d');

  function draw() {
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.fillStyle = '#15171c';
    ctx.fillRect(0, 0, w, h);

    // Fit the plate with a margin; y grows upward like the printer's bed.
    const margin = 40;
    const scale = Math.min((w - margin * 2) / plate.width, (h - margin * 2) / plate.depth);
    const cx = w / 2, cy = h / 2;
    const toX = (mm) => cx + mm * scale;
    const toY = (mm) => cy - mm * scale;

    const hw = plate.width / 2, hd = plate.depth / 2;
    ctx.fillStyle = '#24282f';
    ctx.fillRect(toX(-hw), toY(hd), plate.width * scale, plate.depth * scale);

    for (let mm = -hw; mm <= hw + 0.001; mm += 10) {
      ctx.strokeStyle = Math.abs(mm % 50) < 0.001 ? '#4a5262' : '#343a45';
      ctx.beginPath(); ctx.moveTo(toX(mm), toY(-hd)); ctx.lineTo(toX(mm), toY(hd)); ctx.stroke();
    }
    for (let mm = -hd; mm <= hd + 0.001; mm += 10) {
      ctx.strokeStyle = Math.abs(mm % 50) < 0.001 ? '#4a5262' : '#343a45';
      ctx.beginPath(); ctx.moveTo(toX(-hw), toY(mm)); ctx.lineTo(toX(hw), toY(mm)); ctx.stroke();
    }

    // Axes from the plate center.
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#ef5b5b';
    ctx.beginPath(); ctx.moveTo(toX(0), toY(0)); ctx.lineTo(toX(30), toY(0)); ctx.stroke();
    ctx.strokeStyle = '#4cc38a';
    ctx.beginPath(); ctx.moveTo(toX(0), toY(0)); ctx.lineTo(toX(0), toY(30)); ctx.stroke();
    ctx.lineWidth = 1;

    ctx.fillStyle = '#9aa1b0';
    ctx.font = '12px Segoe UI, sans-serif';
    ctx.fillText(`${plate.width} × ${plate.depth} mm build plate`, toX(-hw), toY(hd) - 10);
  }

  new ResizeObserver(draw).observe(canvas);
  return { redraw: draw };
}
