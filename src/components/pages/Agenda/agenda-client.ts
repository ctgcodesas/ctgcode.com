/**
 * Comportamiento de la página de agenda (co-ubicado con Agenda.astro).
 *
 * Flujo: pide los huecos (UTC) a la API → los agrupa por día EN LA ZONA del
 * visitante → calendario → horas → cronómetro + resumen → formulario →
 * POST /v1/bookings con el token de Turnstile → confirmación (Meet + .ics).
 */

import { phoneExampleForTimeZone } from "./dial-codes";

type Texts = {
  status: Record<"loading" | "empty" | "pickDay" | "pickTime" | "slotsAvailable" | "noneAvailable", string>;
  periods: Record<"morning" | "afternoon" | "evening", string>;
  clocks: Record<"you" | "cartagena" | "madrid" | "now", string>;
  summary: Record<"label" | "empty" | "meet" | "change", string>;
  errors: Record<
    "slotTaken" | "captcha" | "captchaPending" | "invalid" | "rateLimited" | "unavailable" | "network" | "fallback",
    string
  >;
  success: Record<"eyebrow" | "title" | "body" | "meet" | "ics" | "icsHint" | "again", string>;
  submit: string;
  submitting: string;
  minutes: string;
  detected: string;
};

type Config = { api: string; siteKey: string; lang: "es" | "en"; t: Texts };

type Turnstile = {
  render: (el: HTMLElement, opts: Record<string, unknown>) => string;
  reset: (id?: string) => void;
};

declare global {
  interface Window {
    turnstile?: Turnstile;
    agdTurnstileReady?: () => void;
    gtag?: (...args: unknown[]) => void;
  }
}

const PORTS = { ctg: "America/Bogota", mad: "Europe/Madrid" } as const;

export function initAgenda(): void {
  const root = document.querySelector<HTMLElement>("[data-agenda]");
  const cfgEl = document.getElementById("agd-config");
  if (!root || !cfgEl?.textContent) return;

  const cfg = JSON.parse(cfgEl.textContent) as Config;
  const T = cfg.t;
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  // Formatear en el idioma de la página, pero con la variante regional del
  // navegador si coincide (es-ES → 24 h; es-CO → a. m./p. m.).
  const fmtLocale =
    (navigator.languages || [navigator.language]).find((l) => l.toLowerCase().startsWith(cfg.lang)) ?? cfg.lang;

  const $ = <E extends Element = HTMLElement>(sel: string) => root.querySelector<E>(sel) as E;
  const els = {
    durations: Array.from(root.querySelectorAll<HTMLInputElement>("[data-duration]")),
    tz: $<HTMLSelectElement>("[data-tz]"),
    weekdays: $("[data-weekdays]"),
    days: $("[data-days]"),
    dayStatus: $("[data-day-status]"),
    times: $("[data-times]"),
    timeStatus: $("[data-time-status]"),
    clocks: Array.from(root.querySelectorAll<HTMLElement>("[data-clock]")),
    summary: $("[data-summary-text]"),
    formWrap: $("[data-form-wrap]"),
    form: $<HTMLFormElement>("[data-form]"),
    turnstile: $("[data-turnstile]"),
    error: $("[data-error]"),
    submit: $<HTMLButtonElement>("[data-submit]"),
    done: $("[data-done]"),
    doneBody: $("[data-done-body]"),
    doneMeet: $<HTMLAnchorElement>("[data-done-meet]"),
    doneIcs: $<HTMLAnchorElement>("[data-done-ics]"),
    again: $<HTMLButtonElement>("[data-again]"),
    details: document.getElementById("agenda-details") as HTMLElement,
    timeSection: document.getElementById("agenda-time") as HTMLElement,
    phone: $<HTMLInputElement>("[data-phone]"),
  };

  const detectedTz = safeTz(Intl.DateTimeFormat().resolvedOptions().timeZone) ?? "UTC";

  const state = {
    duration: 30,
    tz: detectedTz,
    slots: [] as Date[],
    day: null as string | null,
    slot: null as Date | null,
    token: "",
    widgetId: undefined as string | undefined,
    turnstileRequested: false,
    loading: false,
    sending: false,
  };

  // ---- formateadores (en caché por zona) ----------------------------------
  const cache = new Map<string, Intl.DateTimeFormat>();
  const fmt = (key: string, opts: Intl.DateTimeFormatOptions, locale = fmtLocale) => {
    const id = `${locale}|${key}|${opts.timeZone ?? ""}`;
    let f = cache.get(id);
    if (!f) {
      f = new Intl.DateTimeFormat(locale, opts);
      cache.set(id, f);
    }
    return f;
  };
  const dayKey = (d: Date, tz = state.tz) =>
    fmt("key", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }, "en-CA").format(d);
  const hm = (d: Date, tz: string) => {
    const parts = fmt("hm", { timeZone: tz, hour: "numeric", minute: "numeric", hourCycle: "h23" }, "en-GB").formatToParts(d);
    const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
    return { h: get("hour") % 24, m: get("minute") };
  };
  const timeLabel = (d: Date, tz = state.tz) => fmt("time", { timeZone: tz, hour: "numeric", minute: "2-digit" }).format(d);
  const shortDay = (d: Date, tz: string) => fmt("sday", { timeZone: tz, weekday: "short", day: "numeric" }).format(d);
  const longDate = (d: Date, tz = state.tz) =>
    fmt("ldate", { timeZone: tz, weekday: "long", day: "numeric", month: "long" }).format(d);
  const tzOffset = (tz: string, at = new Date()) =>
    fmt("off", { timeZone: tz, timeZoneName: "shortOffset" }, "en-US")
      .formatToParts(at)
      .find((p) => p.type === "timeZoneName")?.value.replace("GMT", "UTC") ?? "";
  const interpolate = (s: string, vars: Record<string, string | number>) =>
    s.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ""));

  // ---- zona horaria -------------------------------------------------------
  function fillTimezones() {
    const supported = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.("timeZone") ?? [];
    const zones = Array.from(new Set([detectedTz, PORTS.ctg, PORTS.mad, ...supported])).sort();
    const frag = document.createDocumentFragment();
    for (const zone of zones) {
      const opt = document.createElement("option");
      opt.value = zone;
      const name = zone.replace(/_/g, " ");
      opt.textContent = `${name} (${tzOffset(zone)})${zone === detectedTz ? ` · ${T.detected}` : ""}`;
      opt.selected = zone === state.tz;
      frag.append(opt);
    }
    els.tz.append(frag);
  }

  // ---- huecos -------------------------------------------------------------
  async function loadSlots() {
    state.loading = true;
    els.dayStatus.textContent = T.status.loading;
    root.setAttribute("aria-busy", "true");
    try {
      const res = await fetch(`${cfg.api}/v1/slots?duration=${state.duration}`, { headers: { Accept: "application/json" } });
      if (!res.ok) throw new Error(String(res.status));
      const data = (await res.json()) as { slots: string[] };
      state.slots = data.slots.map((s) => new Date(s));
      if (state.slot && !state.slots.some((s) => s.getTime() === state.slot!.getTime())) state.slot = null;
      renderCalendar();
    } catch (err) {
      state.slots = [];
      els.days.replaceChildren();
      els.weekdays.replaceChildren();
      showStatusError(els.dayStatus, err instanceof TypeError ? T.errors.network : T.errors.unavailable);
    } finally {
      state.loading = false;
      root.removeAttribute("aria-busy");
    }
  }

  function showStatusError(target: HTMLElement, message: string) {
    target.replaceChildren(document.createTextNode(`${message} `));
    const a = document.createElement("a");
    a.href = "#contact";
    a.textContent = T.errors.fallback;
    target.append(a);
    target.dataset.tone = "error";
  }

  // ---- calendario ---------------------------------------------------------
  const ymd = (key: string) => {
    const [y, m, d] = key.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, d));
  };
  const keyOf = (d: Date) => d.toISOString().slice(0, 10);

  function renderCalendar() {
    const byDay = new Map<string, number>();
    for (const s of state.slots) {
      const k = dayKey(s);
      byDay.set(k, (byDay.get(k) ?? 0) + 1);
    }
    const keys = [...byDay.keys()].sort();
    els.dayStatus.removeAttribute("data-tone");

    if (!keys.length) {
      els.days.replaceChildren();
      els.weekdays.replaceChildren();
      els.dayStatus.textContent = T.status.empty;
      state.day = null;
      renderTimes();
      return;
    }

    const todayKey = dayKey(new Date());
    // La rejilla empieza el domingo de la semana de hoy y acaba el sábado de la
    // semana del último día con huecos: así el fin de semana (casi siempre sin
    // huecos) queda repartido en los bordes y no como un bloque muerto al final.
    const start = ymd(todayKey < keys[0] ? todayKey : keys[0]);
    start.setUTCDate(start.getUTCDate() - start.getUTCDay());
    const end = ymd(keys[keys.length - 1]);
    end.setUTCDate(end.getUTCDate() + (6 - end.getUTCDay()));

    // Cabecera D L M X J V S, en el idioma de la página.
    const week = fmt("wd", { weekday: "narrow", timeZone: "UTC" });
    const weekLong = fmt("wdl", { weekday: "long", timeZone: "UTC" });
    els.weekdays.replaceChildren(
      ...Array.from({ length: 7 }, (_, i) => {
        const d = new Date(start);
        d.setUTCDate(start.getUTCDate() + i);
        const span = document.createElement("span");
        span.textContent = week.format(d);
        span.title = weekLong.format(d);
        return span;
      }),
    );

    if (!state.day || !byDay.has(state.day)) state.day = keys[0];

    const monthFmt = fmt("mon", { month: "short", timeZone: "UTC" });
    const labelFmt = fmt("dlabel", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
    const frag = document.createDocumentFragment();
    let first = true;
    for (const d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
      const key = keyOf(d);
      const count = byDay.get(key) ?? 0;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "agd-day";
      btn.dataset.day = key;
      btn.disabled = count === 0;
      if (key < todayKey) btn.dataset.past = "";
      if (key === todayKey) btn.dataset.today = "";
      if (key === state.day) btn.setAttribute("aria-pressed", "true");
      else btn.setAttribute("aria-pressed", "false");
      btn.setAttribute(
        "aria-label",
        `${labelFmt.format(d)} · ${count ? interpolate(T.status.slotsAvailable, { n: count }) : T.status.noneAvailable}`,
      );
      if (first || d.getUTCDate() === 1) {
        const mon = document.createElement("span");
        mon.className = "agd-day-mon";
        mon.textContent = monthFmt.format(d).replace(".", "");
        btn.append(mon);
      }
      const num = document.createElement("span");
      num.className = "agd-day-num";
      num.textContent = String(d.getUTCDate());
      btn.append(num);
      if (count) {
        const dots = document.createElement("span");
        dots.className = "agd-day-load";
        dots.style.setProperty("--load", String(Math.min(1, count / 30)));
        btn.append(dots);
      }
      frag.append(btn);
      first = false;
    }
    els.days.replaceChildren(frag);
    els.dayStatus.textContent = "";
    renderTimes();
  }

  function selectDay(key: string) {
    state.day = key;
    for (const b of els.days.querySelectorAll<HTMLButtonElement>(".agd-day")) {
      b.setAttribute("aria-pressed", String(b.dataset.day === key));
    }
    if (state.slot && dayKey(state.slot) !== key) setSlot(null);
    renderTimes();
  }

  // ---- horas --------------------------------------------------------------
  function renderTimes() {
    els.timeStatus.removeAttribute("data-tone");
    if (!state.day) {
      els.times.replaceChildren();
      els.timeStatus.textContent = state.slots.length ? T.status.pickDay : "";
      return;
    }
    const daySlots = state.slots.filter((s) => dayKey(s) === state.day);
    if (!daySlots.length) {
      els.times.replaceChildren();
      els.timeStatus.textContent = T.status.empty;
      return;
    }
    const groups: Record<keyof Texts["periods"], Date[]> = { morning: [], afternoon: [], evening: [] };
    for (const s of daySlots) {
      const { h } = hm(s, state.tz);
      groups[h < 12 ? "morning" : h < 19 ? "afternoon" : "evening"].push(s);
    }
    const frag = document.createDocumentFragment();
    (Object.keys(groups) as (keyof typeof groups)[]).forEach((period) => {
      if (!groups[period].length) return;
      const block = document.createElement("div");
      block.className = "agd-period";
      const title = document.createElement("p");
      title.className = "agd-period-title";
      title.textContent = T.periods[period];
      const list = document.createElement("div");
      list.className = "agd-slots";
      list.setAttribute("role", "group");
      list.setAttribute("aria-label", `${T.periods[period]} · ${longDate(groups[period][0])}`);
      for (const s of groups[period]) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "agd-slot";
        b.dataset.slot = s.toISOString();
        b.textContent = timeLabel(s);
        b.setAttribute("aria-pressed", String(state.slot?.getTime() === s.getTime()));
        list.append(b);
      }
      block.append(title, list);
      frag.append(block);
    });
    els.times.replaceChildren(frag);
    els.timeStatus.textContent = state.slot ? "" : T.status.pickTime;
  }

  function setSlot(slot: Date | null, scroll = false) {
    state.slot = slot;
    for (const b of els.times.querySelectorAll<HTMLButtonElement>(".agd-slot")) {
      b.setAttribute("aria-pressed", String(!!slot && b.dataset.slot === slot.toISOString()));
    }
    els.timeStatus.textContent = slot ? "" : state.day ? T.status.pickTime : "";
    renderSummary();
    updateClocks();
    // Sin hora no se puede enviar: el botón queda desactivado de verdad.
    els.submit.disabled = !slot;
    if (slot) {
      clearError();
      requestTurnstile();
      // En una sola columna el formulario queda debajo: se lleva al visitante.
      if (scroll && window.matchMedia("(max-width: 61.999rem)").matches) {
        els.details.scrollIntoView({ behavior: reduceMotion.matches ? "auto" : "smooth", block: "start" });
      }
    }
  }

  // ---- cronómetro ---------------------------------------------------------
  const lastDeg = new Map<Element, number>();
  function rotate(el: Element | null, deg: number) {
    if (!el) return;
    // Siempre gira hacia delante por el camino corto: sin vueltas locas.
    const prev = lastDeg.get(el);
    let next = deg;
    if (prev !== undefined) {
      const delta = ((((deg - prev) % 360) + 540) % 360) - 180;
      next = prev + delta;
    }
    lastDeg.set(el, next);
    (el as SVGElement).style.transform = `rotate(${next}deg)`;
  }

  function updateClocks() {
    const at = state.slot ?? new Date();
    for (const clock of els.clocks) {
      const tz = clock.dataset.tz || state.tz;
      const { h, m } = hm(at, tz);
      rotate(clock.querySelector(".agd-hand--h"), (h % 12) * 30 + m * 0.5);
      rotate(clock.querySelector(".agd-hand--m"), m * 6);
      clock.dataset.daylight = h >= 6 && h < 18 ? "day" : "night";
      clock.querySelector("[data-clock-time]")!.textContent = timeLabel(at, tz);
      clock.querySelector("[data-clock-day]")!.textContent = state.slot ? shortDay(at, tz) : T.clocks.now;
      clock.setAttribute(
        "aria-label",
        `${clock.querySelector(".agd-clock-label")?.textContent}: ${longDate(at, tz)}, ${timeLabel(at, tz)} (${tz.replace(/_/g, " ")})`,
      );
    }
  }

  function renderSummary() {
    if (!state.slot) {
      els.summary.textContent = T.summary.empty;
      return;
    }
    const end = new Date(state.slot.getTime() + state.duration * 60_000);
    const date = longDate(state.slot);
    els.summary.replaceChildren();
    const strong = document.createElement("strong");
    strong.textContent = `${date.charAt(0).toUpperCase()}${date.slice(1)} · ${timeLabel(state.slot)}–${timeLabel(end)}`;
    const meta = document.createElement("span");
    meta.className = "agd-summary-meta";
    meta.textContent = `${state.duration} ${T.minutes} · ${T.summary.meet} · ${state.tz.replace(/_/g, " ")} (${tzOffset(state.tz, state.slot)})`;
    els.summary.append(strong, meta);
  }

  // ---- Turnstile ----------------------------------------------------------
  function requestTurnstile() {
    if (state.turnstileRequested) return;
    state.turnstileRequested = true;
    window.agdTurnstileReady = () => {
      if (!window.turnstile) return;
      state.widgetId = window.turnstile.render(els.turnstile, {
        sitekey: cfg.siteKey,
        theme: "dark",
        language: cfg.lang,
        appearance: "interaction-only",
        action: "agenda",
        callback: (token: string) => {
          state.token = token;
          if (els.error.dataset.kind === "captcha") clearError();
        },
        "expired-callback": () => (state.token = ""),
        "error-callback": () => {
          state.token = "";
        },
      });
    };
    const s = document.createElement("script");
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=agdTurnstileReady";
    s.async = true;
    s.defer = true;
    document.head.append(s);
  }

  function resetTurnstile() {
    state.token = "";
    if (window.turnstile && state.widgetId !== undefined) window.turnstile.reset(state.widgetId);
  }

  // ---- errores ------------------------------------------------------------
  function showError(message: string, kind = "", withFallback = false) {
    els.error.replaceChildren(document.createTextNode(message));
    if (withFallback) {
      els.error.append(" ");
      const a = document.createElement("a");
      a.href = "#contact";
      a.textContent = T.errors.fallback;
      els.error.append(a);
    }
    els.error.dataset.kind = kind;
    els.error.hidden = false;
  }
  function clearError() {
    els.error.hidden = true;
    els.error.textContent = "";
    delete els.error.dataset.kind;
    for (const f of els.form.querySelectorAll("[aria-invalid]")) f.removeAttribute("aria-invalid");
  }

  // ---- envío --------------------------------------------------------------
  const submitLabel = () => els.submit.querySelector(".cta-label") ?? els.submit;

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    if (state.sending) return;
    clearError();

    if (!state.slot) {
      showError(T.status.pickTime);
      els.timeSection.scrollIntoView({ behavior: reduceMotion.matches ? "auto" : "smooth", block: "start" });
      return;
    }
    if (!state.token) {
      requestTurnstile();
      showError(T.errors.captchaPending, "captcha");
      return;
    }

    const data = new FormData(els.form);
    const value = (k: string) => String(data.get(k) ?? "").trim();
    const payload = {
      start: state.slot.toISOString(),
      duration: state.duration,
      name: value("name"),
      email: value("email"),
      company: value("company") || null,
      phone: value("phone") || null,
      topic: value("topic") || null,
      meeting_language: value("meeting_language") || cfg.lang,
      locale: cfg.lang,
      timezone: state.tz,
      turnstile_token: state.token,
      website: els.form.querySelector<HTMLInputElement>("[data-hp]")?.value ?? "",
      privacy_consent: data.get("privacy_consent") === "true",
    };

    state.sending = true;
    els.submit.setAttribute("aria-busy", "true");
    submitLabel().textContent = T.submitting;

    try {
      const res = await fetch(`${cfg.api}/v1/bookings`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => ({}));

      if (res.ok) {
        showDone(body as { start: string; meet_url: string | null; ics_url: string }, payload.email);
        return;
      }

      resetTurnstile();
      const code = (body as { error?: string }).error;
      if (res.status === 409) {
        showError(T.errors.slotTaken);
        setSlot(null);
        await loadSlots();
      } else if (code === "captcha_failed") {
        showError(T.errors.captcha, "captcha");
      } else if (res.status === 422) {
        const fields = (body as { fields?: string[] }).fields ?? [];
        for (const name of fields) {
          const field = els.form.elements.namedItem(name);
          if (field instanceof Element) field.setAttribute("aria-invalid", "true");
        }
        showError(T.errors.invalid);
      } else if (res.status === 429) {
        showError(T.errors.rateLimited, "", true);
      } else {
        showError(T.errors.unavailable, "", true);
      }
    } catch {
      resetTurnstile();
      showError(T.errors.network, "", true);
    } finally {
      state.sending = false;
      els.submit.removeAttribute("aria-busy");
      submitLabel().textContent = T.submit;
    }
  }

  function showDone(res: { meet_url: string | null; ics_url: string }, email: string) {
    els.doneBody.textContent = interpolate(T.success.body, { email });
    if (res.meet_url) {
      els.doneMeet.href = res.meet_url;
      els.doneMeet.textContent = res.meet_url.replace(/^https?:\/\//, "");
      els.doneMeet.closest("li")!.hidden = false;
    } else {
      els.doneMeet.closest("li")!.hidden = true;
    }
    els.doneIcs.href = res.ics_url;
    els.formWrap.hidden = true;
    els.done.hidden = false;
    root.setAttribute("data-booked", "");
    els.done.focus();

    window.gtag?.("event", "generate_lead", {
      form_name: "agenda",
      page_location: window.location.href,
      page_title: document.title,
    });
  }

  function again() {
    els.form.reset();
    els.done.hidden = true;
    els.formWrap.hidden = false;
    root.removeAttribute("data-booked");
    setSlot(null);
    resetTurnstile();
    void loadSlots();
    els.timeSection.scrollIntoView({ behavior: reduceMotion.matches ? "auto" : "smooth", block: "start" });
  }

  // ---- eventos ------------------------------------------------------------
  els.durations.forEach((r) =>
    r.addEventListener("change", () => {
      if (!r.checked) return;
      state.duration = Number(r.value);
      setSlot(null);
      void loadSlots();
    }),
  );

  // El prefijo del teléfono sigue a la zona elegida (Madrid → +34, Bogotá →
  // +57…); si la zona no se reconoce, Colombia, de donde somos.
  const updatePhone = () => {
    els.phone.placeholder = phoneExampleForTimeZone(state.tz);
  };
  updatePhone();

  els.tz.addEventListener("change", () => {
    state.tz = safeTz(els.tz.value) ?? detectedTz;
    updatePhone();
    // El día elegido puede no existir igual en la nueva zona: se conserva la
    // hora elegida (es un instante) y se recalcula todo a su alrededor.
    if (state.slot) state.day = dayKey(state.slot);
    renderCalendar();
    renderSummary();
    updateClocks();
  });

  els.days.addEventListener("click", (e) => {
    if (root.hasAttribute("data-booked")) return;
    const btn = (e.target as Element).closest<HTMLButtonElement>(".agd-day");
    if (btn && !btn.disabled && btn.dataset.day) selectDay(btn.dataset.day);
  });

  // Flechas entre días habilitados: la rejilla se recorre como un calendario.
  els.days.addEventListener("keydown", (e) => {
    const steps: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    if (!(e.key in steps)) return;
    const all = Array.from(els.days.querySelectorAll<HTMLButtonElement>(".agd-day"));
    let i = all.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0) return;
    e.preventDefault();
    do i += steps[e.key];
    while (i >= 0 && i < all.length && all[i].disabled);
    all[i]?.focus();
  });

  els.times.addEventListener("click", (e) => {
    if (root.hasAttribute("data-booked")) return;
    const btn = (e.target as Element).closest<HTMLButtonElement>(".agd-slot");
    if (btn?.dataset.slot) setSlot(new Date(btn.dataset.slot), true);
  });

  els.form.addEventListener("submit", submit);
  els.form.addEventListener("focusin", requestTurnstile, { once: true });
  els.again.addEventListener("click", again);

  // ---- relevo desde un agente (MCP) ---------------------------------------
  // `get_booking_link` del servidor MCP devuelve `/agenda/?start=<ISO>&duration=<30|60>`:
  // la persona llega con la hora ya elegida y termina aquí, con Turnstile y la
  // casilla de consentimiento. En la URL solo viaja la hora, nunca datos personales.
  const params = new URLSearchParams(location.search);
  const prefillDuration = Number(params.get("duration"));
  const prefillRaw = params.get("start");
  const prefillStart = prefillRaw ? new Date(prefillRaw) : null;
  const prefill = prefillStart && !Number.isNaN(prefillStart.getTime()) ? prefillStart : null;
  if (prefillDuration === 30 || prefillDuration === 60) {
    state.duration = prefillDuration;
    for (const r of els.durations) r.checked = Number(r.value) === prefillDuration;
  }
  if (prefillRaw || params.has("duration")) {
    // Se consume una sola vez: recargar no vuelve a aplicar una hora vieja.
    params.delete("start");
    params.delete("duration");
    const qs = params.toString();
    history.replaceState(history.state, "", `${location.pathname}${qs ? `?${qs}` : ""}${location.hash}`);
  }

  function applyPrefill(at: Date) {
    const match = state.slots.find((s) => s.getTime() === at.getTime());
    if (match) {
      state.day = dayKey(match);
      renderCalendar();
      setSlot(match);
      els.details.scrollIntoView({ behavior: reduceMotion.matches ? "auto" : "smooth", block: "start" });
      return;
    }
    // Ya no está libre: se abre su día si aún quedan huecos y se avisa.
    const key = dayKey(at);
    if (state.slots.some((s) => dayKey(s) === key)) {
      state.day = key;
      renderCalendar();
    }
    els.timeStatus.textContent = T.status.prefillUnavailable;
    els.timeStatus.dataset.tone = "error";
  }

  // ---- arranque -----------------------------------------------------------
  fillTimezones();
  updateClocks();
  // Mientras no haya hora elegida, el cronómetro marca la hora real.
  window.setInterval(() => {
    if (!state.slot) updateClocks();
  }, 30_000);
  void loadSlots().then(() => {
    if (prefill && state.slots.length) applyPrefill(prefill);
  });
}

function safeTz(tz: string | undefined): string | null {
  if (!tz) return null;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz;
  } catch {
    return null;
  }
}
