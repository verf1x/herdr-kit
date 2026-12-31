// Coordinates in the scrolling strip, in logical pixels. The viewport clips the lens and tabs together.
export const TAB_HEIGHT = 28, TAB_GAP = 3;

export function tabTarget(ids, selected, widths) {
  let left = 0;
  for (const id of ids) {
    const width = widths.get(id);
    if (!Number.isFinite(width) || width <= 0) return null;
    if (id === selected) return { x: left + width / 2, width };
    left += width + TAB_GAP;
  }
  return null;
}

// Analytic damped spring from the Stillglass specification. Velocity is in pixels per millisecond.
function edge(displacement, velocity, frequency, time) {
  const damping = 0.76 * frequency, oscillation = Math.sqrt(frequency ** 2 - damping ** 2);
  const decay = Math.exp(-damping * time), cos = Math.cos(oscillation * time), sin = Math.sin(oscillation * time) / oscillation;
  return {
    displacement: decay * (displacement * cos + (velocity + damping * displacement) * sin),
    velocity: decay * (velocity * cos - (damping * velocity + frequency ** 2 * displacement) * sin),
  };
}

function rest({ x, width }) {
  return { x, width, height: TAB_HEIGHT, natural: width, leftSpeed: 0, rightSpeed: 0, done: true };
}

export class TabLens {
  sample(now) {
    const { start, target } = this, time = Math.max(0, now - this.since);
    if (!start || time >= 420) return rest(target);
    if (!time) return { ...start, done: false };
    const distance = target.x - start.x, delta = (start.width - target.width) / 2;
    const left = edge(-distance - delta, start.leftSpeed, distance < 0 ? 0.034 : 0.022, time);
    const right = edge(-distance + delta, start.rightSpeed, distance > 0 ? 0.034 : 0.022, time);
    const natural = target.width + (start.natural - target.width) * (1 + 0.03 * time) * Math.exp(-0.03 * time);
    const maxStretch = Math.min(0.38 * natural, 2 * TAB_HEIGHT);
    const width = Math.max(0.90 * natural, Math.min(natural + maxStretch, target.width + right.displacement - left.displacement));
    return {
      x: target.x + (left.displacement + right.displacement) / 2, width, natural,
      height: TAB_HEIGHT * (1 - 0.38 * (width / natural - 1)),
      leftSpeed: left.velocity, rightSpeed: right.velocity, done: false,
    };
  }

  show(group, target, reduced, now) {
    if (!target || group !== this.group || reduced) this.start = this.target = null;
    this.group = group;
    if (!target) return null;
    if (this.target?.x !== target.x || this.target?.width !== target.width) {
      this.start = this.target && this.sample(now);
      this.target = target;
      this.since = now;
    }
    return this.sample(now);
  }
}
