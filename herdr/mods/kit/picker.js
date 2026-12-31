// Who answers: the agent, its model, how hard it thinks and how fast. One menu for the message field and for whatever else starts a thread, so the two never drift apart.
import { OrbitScene } from "./orbit-scene.js";
import { div, image } from "gpui-kit";
import { h_flex, v_flex, InputState } from "gpui-base";
import { checking, home } from "herdr";
import { absent, agentOf, here, inShell, loginOf } from "./agents.js";
import { action } from "./comments.js";
import { glassOn } from "./glass.js";
import { keep, known as kept } from "./known.js";
import { T } from "./lang.js";
import { sift } from "./menus.js";
import { pill } from "./motion.js";
import * as store from "./store.js";
import { LensStrip } from "./tab-lens-view.js";
import { EFFORTS, modelName, speedsOf, suits, wrong } from "./talk.js";
import { icon, line, programIcon } from "./ui.js";

export class Picker {
  /** `heard(catalog)`: what the agents offer has been read anew. */
  constructor(engine, menus, heard) {
    Object.assign(this, { engine, menus, heard, catalog: {}, every: false, more: false });
    this.models = InputState.new({ placeholder: T("Find a model") });
    this.models.on("change", (_e, cx) => cx.notify());
    for (const [event, focused] of [["focus", true], ["blur", false]]) {
      this.models.on(event, (_e, cx) => { this.filterFocused = focused; if (glassOn()) cx.notify(); });
    }
  }
  /** What `agent` runs with: `set` is chosen here, `actual` is the model that answers, the rest is its own settings. */
  now(agent, set, actual) {
    const now = this.catalog[agent]?.now ?? {}, models = (this.catalog[agent]?.models ?? []).filter(m => m.id !== "default"), id = set.model ?? actual ?? now.model, name = here().length ? modelName(id, models) ?? T("Model") : T("Install an agent");
    const known = models.find(m => m.id === id) ?? models.find(m => modelName(m.id, models) === name), effort = set.effort ?? now.effort, speeds = speedsOf(known), speed = speeds.find(s => s.id === (set.speed ?? now.speed)) ?? speeds[0];
    return { models, name, known, effort, speeds, speed, fast: Boolean(speed) && speed !== speeds[0], was: set.speed ?? now.speed };
  }
  opened(cx, agent, known) { this.every = this.more = this.filterFocused = false; this.agentLens = null; this.models.set_value(""); this.recount(cx); this.offer(cx, agent); if (known) this.offer(cx, agent, known.id); }
  /** What an agent offers it tells when it's started: that waits for the person to choose it. With a model: how hard that one thinks. */
  offer(cx, agent, model) {
    const a = agentOf(agent), known = model && a.models?.find(m => m.id === model), key = `${agent}:${model ?? ""}`, asked = this.offered ??= new Map();
    if (!a.acp || !a.installed || checking() || model && (!known || known.efforts) || asked.get(key) === "" || Date.now() - (asked.get(`at:${key}`) ?? 0) < 3000) return;
    asked.set(key, ""); asked.set(`at:${key}`, Date.now());
    cx.spawn(async cx => { try { await this.engine.call("catalog.look", { agent, ...(model ? { model } : {}) }); asked.set(key, null); } catch (e) { asked.set(key, wrong(e).text); asked.set(`why:${key}`, e.code); } cx.notify(); });
  }
  /** Something may have been installed since. */
  recount(cx) { cx.spawn(async cx => { try { this.heard(await this.engine.call("catalog")); keep(kept().topics, "catalog", this.catalog); cx.notify(); } catch {} }); }

  connectOrbit(cx) {
    this.scene = new OrbitScene(cx, this.engine, () => this.menus.now === "orbit" && !this.versions);
  }

  orbitKey(key, cx) {
    if (key === "escape") {
      if (this.versions) this.versions = false;
      else this.menus.close();
    } else if (!this.versions && (key === "left" || key === "right")) {
      this.step?.(key === "left" ? -1 : 1, cx);
    }
  }

  orbit(t, set, actual, choose, focus) {
    const { models, known, name, effort, speeds, speed, was } = this.now("codex", set, actual);
    const open = cx => {
      this.versions = false; this.press = null; this.scene?.reset();
      this.opened(cx, "codex", known);
      focus.focus();
    };
    return this.menus.menu(t, "orbit", ["🪐"], {
      about: "Orbit", width: 332, anchor: "bottom_right", opened: open, material: Boolean(this.versions),
      items: () => {
        const slots = this.catalog.codex?.orbit;
        const order = slots?.order ?? models.map(m => m.id);
        const index = order.indexOf(slots?.anchors?.[known?.id] ?? known?.id);
        const select = (cx, m) => { if (m && m !== known) choose(cx, suits(m, { effort, speed: was })); };
        this.step = (by, cx) => {
          if (!order.length) return;
          this.direction = by;
          const start = index < 0 && by < 0 ? 0 : index;
          select(cx, models.find(m => m.id === order[(start + by + order.length) % order.length]));
          cx.notify();
        };
        const chip = (id, label, on, run) => h_flex().id("kit-orbit-" + id).h(30).px(8).rounded(8).items_center().justify_center()
          .cursor_pointer().text_color(on ? t.foreground : t.muted).when(on, el => el.bg(t.selected)).hover(s => s.bg(t.hover))
          .on_click((_e, cx) => { run(cx); focus.focus(); cx.notify(); }).child(label);
        if (!models.length) return [div().p(10).child(T("Asking for the list of models…"))];
        if (this.versions) return [
          chip("back", "‹  Orbit", false, () => { this.versions = false; }),
          ...models.map(m => this.menus.item(t, "kit-orbit-version-" + m.id, m === known, modelName(m.id, models), null, cx => select(cx, m))),
        ];
        const planet = (delta, size) => {
          const at = ((index < 0 && delta > 0 ? -1 : Math.max(0, index)) + delta + order.length) % order.length;
          const n = slots?.planets?.[order[at]] ?? at % 4;
          return image("mods/kit/orbit-" + n + ".svg").size(size).flex_none()
            .when(Boolean(this.spin), el => el.spin(18000));
        };
        const row = () => h_flex().w_full().flex_none().items_center().justify_center().flex_wrap().gap(3).py(4);
        const efforts = known?.efforts ?? [];
        const priority = speeds.find(s => /^(fast|priority)$/i.test(s.id) || /^fast$/i.test(s.name));
        const full = this.scene?.panel({
          name: known?.name || name, id: known?.id ?? "", index, order, planets: slots?.planets,
          dir: this.direction ?? 1, efforts, effort, priority, fast: Boolean(priority && speed?.id === priority.id),
          list: () => { this.versions = true; }, step: this.step, focus, choose,
        });
        if (full) return [full];
        return [
          row().child(chip("prev", "‹", false, cx => this.step(-1, cx)))
            .child(v_flex().id("kit-orbit-current").flex_1().min_w(0).h(115).rounded(10).items_center().justify_center().cursor_pointer()
              .bg(t.surface).hover(s => s.bg(t.hover))
              .on_mouse_down("left", e => { this.press = e.position.x; })
              .on_mouse_up("left", (e, cx) => {
                if (this.press == null) return;
                const dx = e.position.x - this.press; this.press = null;
                if (Math.abs(dx) > 18) this.step(dx < 0 ? 1 : -1, cx);
                else this.versions = true;
                focus.focus(); cx.notify();
              }).child(h_flex().items_center().gap(8).children(order.length > 1
                ? [planet(-1, 29), planet(0, 76), planet(1, 29)] : [planet(0, 76)]))
              .child(div().truncate().text_color(t.accent).child(name + " ▾")))
            .child(chip("next", "›", false, cx => this.step(1, cx))),
          ...(efforts.length ? [line(t), row().children(efforts.map((id, i) =>
            chip(id, ["○", "◔", "◑", "◕", "●"][Math.round(i * 4 / Math.max(1, efforts.length - 1))] + " " + (EFFORTS[id] ?? id),
              effort === id, cx => choose(cx, { effort: id })).tooltip(T("Effort"))))] : []),
          line(t), row().children(speeds.map((s, i) =>
            chip(s.id, (i ? "★ " : "") + s.name, speed?.id === s.id, cx => choose(cx, { speed: s.id }))
              .when(i > 0, el => el.text_color(t.ansi5).tooltip(T("Faster replies use more of your limit")))))
            .child(chip("spin", "∞", this.spin, () => { this.spin = !this.spin; }).tooltip(T("Animate planets"))),
        ];
      },
    });
  }

  /** The lines of the menu. `x`: { agent, set, actual, choose(cx, set), hire(cx, agent), at() }, `at` is where to log in: { project, folder }. `speed: false` leaves the speeds out. */
  items(t, x) {
    if (this.more || !here().length) return this.others(t);
    const glass = glassOn();
    const { agent, set, choose } = x, { models, known, effort, speeds, speed, was } = this.now(agent, set, x.actual);
    const chips = (title, key, all, on) => [div().px(9).pt(3).pb(5).flex_none().text_size(12).text_color(t.dim).child(title),
      h_flex().px(5).pb(4).gap(3).flex_none().flex_wrap().when(glass, el => el.role("list_box").accessibility_label(title)).children(all.map(x => h_flex().id(`kit-${key}-${x.id}`).h(glass ? 28 : 26).px(9).items_center().rounded(glass ? 14 : 7).cursor_pointer().text_size(12.5).text_color(x.id === on ? t.foreground : t.muted)
        .when(x.id === on, el => el.bg(t.selected)).when(glass, el => el.role("list_box_option").aria_selected(x.id === on)).hover(s => glass ? s.bg(x.id === on ? t.selected : t.hover).text_color(t.foreground) : s.bg(t.hover))
        .on_click((_e, cx) => { choose(cx, { [key]: x.id }); this.menus.close(); cx.notify(); }).child(x.name)))];
    const q = this.every ? this.models.value().trim().toLowerCase() : "", fit = models.filter(m => m.name.toLowerCase().includes(q) || m.id.toLowerCase().includes(q)), few = this.every ? fit.slice(0, 80) : models.filter((m, i) => i < 5 || m === known), efforts = known?.efforts ?? [], said = this.offered?.get(`${agent}:`);
    return [
      this.team(t, x),
      ...(this.every && models.length > 12 ? [sift(t, this.models, this.filterFocused), line(t)] : []),
      ...few.map(m => this.menus.item(t, `kit-model-${m.id}`, m === known, modelName(m.id, models), null, cx => choose(cx, suits(m, { effort: set.effort, speed: was })))),
      ...(this.every && fit.length > few.length ? [div().px(9).py(6).flex_none().text_size(12).text_color(t.dim).child(T`And ${fit.length - few.length} more, narrow the search`)] : []),
      ...(!this.every && few.length < models.length ? [h_flex().id("kit-models-all").h(29).px(9).flex_none().items_center().rounded(8).cursor_pointer().text_size(12.5).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => {
        this.every = true; cx.notify();
        if (glass && models.length > 12 && this.menus.now === "model") cx.timer.after(40, () => { if (this.every && this.menus.now === "model") this.models.focus(); });
      }).child(T`${models.length - few.length} more`)] : []),
      ...(!models.length || said ? [v_flex().p(9).gap(8).flex_none().items_start().text_color(t.dim).child(div().line_height("18px").child(said || (said === null ? T("The agent chooses the model itself") : T("Asking for the list of models…"))))
        .children(this.offered?.get(`why:${agent}:`) === "login" ? [action(t, "kit-agent-login", T("Log in"), false, () => { const { project, folder } = x.at(); this.menus.close(); store.start(project ?? null, loginOf(agent), folder ?? home()); })] : [])] : []),
      ...(efforts.length ? [line(t), ...chips(T("Effort"), "effort", efforts.map(e => ({ id: e, name: EFFORTS[e] ?? e })), effort)] : []),
      ...(speeds.length && x.speed !== false ? [line(t), ...chips(T("Speed"), "speed", speeds, speed.id),
        div().px(9).pb(6).flex_none().text_size(12).line_height("16px").text_color(t.dim).child(agent === "claude" ? T("Fast is paid from usage credits, beyond the plan") : T("A faster answer uses up the limits sooner"))] : []),
    ];
  }
  /** The agents to choose from. Two stand side by side, more take as many rows as they need. */
  team(t, { agent, hire }) {
    const all = here(), two = all.length === 2, at = all.findIndex(a => a.id === agent), glass = glassOn();
    const width = glass ? 112 : 122, cx = this.menus.motion?.cx;
    let selected = null;
    if (two && at >= 0) {
      if (glass && cx) selected = (this.agentLens ??= new LensStrip()).draw(cx, all.map(a => a.id).join(" "), { x: (at + 0.5) * width, width });
      else if (!glass) selected = pill(t, "kit-agent", 2 + at * width, width, 28, 2, 7);
    }
    const pick = a => (_e, cx) => { this.every = false; hire(cx, a.id); this.offer(cx, a.id); cx.notify(); };
    const agents = all.map(a => h_flex().id(`kit-agent-${a.id}`).h(28).gap(7).items_center().justify_center().rounded(glass ? 14 : 7).cursor_pointer().when(two, el => el.w(width))
        .when(!two, el => el.px(9).when(!glass && a.id === agent, el => el.bg(t.popover)).hover(s => s.text_color(t.foreground)))
        .when(glass, el => el.min_w(0).role("list_box_option").aria_selected(a.id === agent).when(!selected && a.id === agent, el => el.bg(t.selected)).hover(s => s.text_color(t.foreground)))
        .text_color(a.id === agent ? t.foreground : t.dim).on_click(pick(a)).child(programIcon(t, { agent: a.id }, 13)).child(glass ? div().min_w(0).truncate().child(a.name) : a.name));
    const more = absent().length ? [h_flex().id("kit-agent-more").size(28).flex_none().items_center().justify_center().rounded(7).cursor_pointer().text_color(t.dim).hover(s => s.text_color(t.foreground)).tooltip(T("More agents")).accessibility_label(T("More agents")).on_click((_e, cx) => { this.more = true; cx.notify(); }).child(icon("plus", 14))] : [];
    const lens = selected ? [selected] : [];
    const strip = h_flex().relative().flex_none().p(2).mb(5).gap(two ? 0 : 2).rounded(glass ? 16 : 9).bg(glass ? t.surface : t.hover);
    if (!glass) return strip.when(!two, el => el.flex_wrap()).children(lens).children(agents).children(more);
    return strip.child(h_flex().relative().min_w(0).flex_1().role("list_box").accessibility_label(T("Agent"))
      .when(!two, el => el.gap(2).flex_wrap()).children(lens).children(agents)).children(more);
  }
  /** Those that aren't here yet. The person's own terminal runs what their makers tell to run. */
  others(t) {
    return [
      !here().length ? div().px(9).pt(6).pb(5).flex_none().line_height("18px").text_color(t.dim).child(T("There are no agents yet. Choose one to install: a terminal will open")) : h_flex().id("kit-agent-back").h(30).px(7).gap(7).flex_none().items_center().rounded(8).cursor_pointer().text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => { this.more = false; cx.notify(); }).child(icon("chevron-left", 13)).child(T("Install in a terminal")),
      line(t),
      ...absent().map(a => this.menus.item(t, `kit-install-${a.id}`, false, a.name, null, () => store.start(null, a.install ? inShell(a.install) : null, home()), programIcon(t, { agent: a.id }, 14)).tooltip(a.install ?? a.name)),
    ];
  }
}
