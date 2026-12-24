const ACTIVE_STATES = new Set(["focusing", "resting"]);
const KNOWN_STATES = new Set(["ready", "focusing", "paused", "resting", "completed"]);

function clamp(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, value));
}

export function timeSandModel(timer = {}) {
  const duration = Math.max(1, Number(timer.durationMs) || 1);
  const remaining = Number.isFinite(Number(timer.remainingMs)) ? Number(timer.remainingMs) : duration;
  const rawState = ["focus-ended", "rest-ended"].includes(timer.mode) ? "completed" : timer.mode;
  const state = KNOWN_STATES.has(rawState) ? rawState : "ready";
  const progress = Number(clamp(1 - remaining / duration, 0, 1).toFixed(6));
  return Object.freeze({
    state,
    progress,
    flowing: ACTIVE_STATES.has(state),
    palette: timer.phase === "rest" ? "rest" : "focus",
  });
}

export function renderTimeSand(model) {
  const progress = clamp(Number(model?.progress) || 0, 0, 1);
  const state = KNOWN_STATES.has(model?.state) ? model.state : "ready";
  const palette = model?.palette === "rest" ? "rest" : "focus";
  const flowing = Boolean(model?.flowing);
  return `<div class="time-sand" data-time-sand-state="${state}" data-time-sand-palette="${palette}" style="--sand-progress:${progress};--sand-flow:${flowing ? 1 : 0};--sand-palette:${palette}" aria-hidden="true">
    <span class="time-sand__aura"></span>
    <svg class="time-sand__svg" viewBox="0 0 260 320" focusable="false">
      <defs>
        <linearGradient id="timeSandFrame" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" class="time-sand__frame-stop-a" />
          <stop offset="0.5" class="time-sand__frame-stop-b" />
          <stop offset="1" class="time-sand__frame-stop-c" />
        </linearGradient>
        <linearGradient id="timeSandGlass" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stop-color="currentColor" stop-opacity="0.08" />
          <stop offset="0.42" stop-color="#ffffff" stop-opacity="0.34" />
          <stop offset="1" stop-color="currentColor" stop-opacity="0.11" />
        </linearGradient>
        <linearGradient id="timeSandGrain" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" class="time-sand__grain-stop-a" />
          <stop offset="1" class="time-sand__grain-stop-b" />
        </linearGradient>
        <clipPath id="timeSandUpperClip"><path d="M74 66 H186 C180 104 166 132 130 154 C94 132 80 104 74 66 Z" /></clipPath>
        <clipPath id="timeSandLowerClip"><path d="M130 166 C166 188 181 219 187 256 H73 C79 219 94 188 130 166 Z" /></clipPath>
        <filter id="timeSandGlow" x="-80%" y="-80%" width="260%" height="260%"><feGaussianBlur stdDeviation="4" /></filter>
      </defs>

      <g class="time-sand__rune-orbit">
        <circle cx="130" cy="160" r="116" />
        <path d="M130 38v10M130 272v10M8 160h10M242 160h10M44 74l8 8M208 238l8 8M216 74l-8 8M52 238l-8 8" />
        <path class="time-sand__rune-glyphs" d="M67 50l7 5-8 4M193 50l-7 5 8 4M34 158l6-6 5 7M226 158l-6-6-5 7" />
      </g>
      <circle class="time-sand__lunar-scale" cx="130" cy="160" r="102" />
      <circle class="time-sand__core-glow" cx="130" cy="160" r="54" filter="url(#timeSandGlow)" />

      <g class="time-sand__vessel">
        <path class="time-sand__glass" d="M73 62 H187 C182 104 168 134 137 157 L130 161 L123 157 C92 134 78 104 73 62 Z M73 260 H187 C182 218 168 188 137 165 L130 161 L123 165 C92 188 78 218 73 260 Z" fill="url(#timeSandGlass)" />
        <rect class="time-sand__upper-sand" x="69" y="66" width="122" height="90" rx="7" clip-path="url(#timeSandUpperClip)" fill="url(#timeSandGrain)" />
        <rect class="time-sand__lower-sand" x="69" y="166" width="122" height="90" rx="7" clip-path="url(#timeSandLowerClip)" fill="url(#timeSandGrain)" />
        <path class="time-sand__stream" d="M130 151 C127 164 133 178 130 191" />
        <g class="time-sand__particles">
          <circle cx="126" cy="160" r="1.8" /><circle cx="134" cy="171" r="1.3" />
          <circle cx="128" cy="181" r="1.1" /><circle cx="133" cy="188" r="1.5" />
        </g>
        <path class="time-sand__glass-edge" d="M73 62 H187 C182 104 168 134 137 157 L130 161 L123 157 C92 134 78 104 73 62 Z M73 260 H187 C182 218 168 188 137 165 L130 161 L123 165 C92 188 78 218 73 260 Z" />
        <path class="time-sand__pillar is-left" d="M65 53 C56 102 56 218 65 269" />
        <path class="time-sand__pillar is-right" d="M195 53 C204 102 204 218 195 269" />
        <path class="time-sand__cap" d="M55 45 Q130 31 205 45 L198 65 Q130 56 62 65 Z M62 255 Q130 264 198 255 L205 275 Q130 289 55 275 Z" fill="url(#timeSandFrame)" />
        <path class="time-sand__frame-inlay" d="M73 53 Q130 44 187 53 M73 267 Q130 276 187 267" />
      </g>
      <circle class="time-sand__completion-ring" cx="130" cy="160" r="93" />
    </svg>
  </div>`;
}
