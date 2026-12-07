import { View, div } from "gpui-kit";
import {
  Accordion, AccordionHeader, AccordionItem, AccordionPanel, AccordionTrigger,
  Button, Checkbox, HoverCard, Input, InputState, Popover, Progress,
  ProgressIndicator, ProgressTrack, Radio, RadioGroup, Slider, SliderIndicator,
  SliderState, SliderThumb, SliderTrack, Switch, Tab, Tabs, Textarea,
  TextareaState, Toggle, ToggleGroup,
} from "gpui-base";
import { closeOverlay, notify, openOverlay, props, theme } from "herdr";

const MOD = "gpui-ui";
const SECTIONS = ["Overview", "Forms", "Navigation", "Feedback", "Data display", "Agent loaders"];

const LOADER_NAMES = [
  "Braille orbit", "Clock sweep", "Moon phases", "Block fill", "Arrow cycle",
  "Dot corners", "Half circles", "Four windows", "Pulse glyph", "Box corners",
  "Typing dots", "Equalizer", "Signal bars", "Heartbeat", "Dash race",
  "Tiny comet", "Radar sweep", "Breathing ring", "Star twinkle", "Cross blink",
  "Orbit dots", "Satellite", "Dual orbit", "Triple orbit", "Opposite dots",
  "Bar wave", "Stacked bars", "Meter rise", "Piston", "Slide meters",
  "Dot march", "Dot bounce", "Dot cascade", "Dot ping-pong", "Dot chase",
  "Scan line", "Scanner", "Twin sweep", "Progress pulse", "Indeterminate bar",
  "Ripple", "Double ripple", "Square pulse", "Diamond pulse", "Halo",
  "Stepper", "Bits", "Hourglass", "Spinner text", "Windmill",
  "Firework", "Shooting star", "Butterfly", "Pixel heart", "Tiny rocket",
  "Rain cloud", "Lightning", "Orbiting planet", "Comet trail", "Happy face",
  "Winking robot", "Pac maze", "Bouncing ball", "Pinball", "DNA helix",
  "Coffee steam", "Terminal cursor", "Magic wand", "Disco ball", "Aurora wave",
  "Matrix row sweep", "Matrix column sweep", "Matrix snake", "Matrix reverse snake", "Matrix corners",
  "Matrix clockwise", "Matrix counterclockwise", "Matrix inward", "Matrix outward", "Matrix diagonal",
  "Matrix reverse diagonal", "Matrix checkerboard", "Matrix wave", "Matrix double wave", "Matrix pulse",
  "Matrix heartbeat", "Matrix rain", "Matrix bounce", "Matrix pinwheel", "Matrix target",
  "Four by four spiral", "Four by four diamond", "Four by four perimeter", "Four by four zigzag", "Four by four cross",
  "Four by four fill", "Four by four checker", "Four by four collapse", "Four by four bloom", "Four by four starlight",
];

const GLYPHS = [
  ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"],
  ["🕛", "🕐", "🕑", "🕒", "🕓", "🕔", "🕕", "🕖", "🕗", "🕘", "🕙", "🕚"],
  ["◐", "◓", "◑", "◒"],
  ["░", "▒", "▓", "█", "▓", "▒"],
  ["←", "↖", "↑", "↗", "→", "↘", "↓", "↙"],
  ["⠄", "⠆", "⠇", "⠧", "⠷", "⠿", "⠷", "⠧", "⠇", "⠆"],
  ["◴", "◷", "◶", "◵"],
  ["▖", "▘", "▝", "▗"],
  ["·", "○", "●", "○"],
  ["┏", "┓", "┛", "┗"],
  [".", "..", "..."],
  ["▂", "▄", "▆", "█", "▆", "▄", "▂"],
  ["▁", "▃", "▅", "▇", "▅", "▃"],
  ["♡", "♥", "♡"],
  ["—", "–", "·", "–"],
  ["·", "∙", "•", "∙"],
  ["⌁", "⌇", "⌁", "⌇"],
  ["○", "◔", "◑", "◕", "●"],
  ["✦", "✧", "✦", "·"],
  ["+", "×", "+", "·"],
];

function rgb(color) {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})(?:[0-9a-f]{2})?$/i.exec(color ?? "");
  if (!match) return [128, 128, 128];
  const value = match[1].length === 3 ? [...match[1]].map((x) => x + x).join("") : match[1];
  return [0, 2, 4].map((i) => parseInt(value.slice(i, i + 2), 16));
}

function alpha(color, opacity) {
  const value = rgb(color).map((n) => Math.round(n).toString(16).padStart(2, "0")).join("");
  return `#${value}${Math.round(opacity * 255).toString(16).padStart(2, "0")}`;
}

function mix(a, b, amount) {
  const left = rgb(a), right = rgb(b);
  return "#" + left.map((value, i) => Math.round(value + (right[i] - value) * amount)
    .toString(16).padStart(2, "0")).join("");
}

export default class GpuiUi extends View {
  init(p) {
    const requested = p?.section ?? props()?.section;
    this.section = Number.isInteger(requested) ? Math.max(0, Math.min(SECTIONS.length - 1, requested)) : 0;
    this.checks = [true, false, false];
    this.switches = { alerts: true, compact: false };
    this.radio = "GitHub";
    this.toggles = ["bold", "align-left"];
    this.plan = "Pro";
    this.volume = 64;
    this.folder = "src";
    this.expanded = { src: true, components: true };
    this.accordion = "controls";
    this.saved = false;
    this.loaderPreview = 0;
    this.form = {
      name: InputState.new({ placeholder: "Project name", value: "GPUI playground" }),
      email: InputState.new({ placeholder: "you@example.com" }),
      notes: TextareaState.new({ placeholder: "Describe the goal of this project…", rows: 3 }),
    };
    this.form.email.on("submit", (_event, cx) => { this.save(cx); });
    this.slider = SliderState.new({ min: 0, max: 100, value: this.volume });
    this.slider.on("change", (value, cx) => { this.volume = Number(value); cx.notify(); });
    this.slider.on("release", (value) => { this.volume = Number(value); });
  }

  close() {
    this.form.name.release();
    this.form.email.release();
    this.form.notes.release();
    this.slider.release();
  }

  render() {
    const p = props() ?? {};
    if (p.demo === "dialog") return this.dialog(theme());
    if (p.demo === "popup") return this.popup(theme());
    if (p.demo === "window") return this.floatingWindow(theme());

    const t = theme();
    return div().id("gpui-ui").size_full().bg(t.background).text_color(t.foreground)
      .child(div().h_full().flex().min_h(0)
        .child(this.sidebar(t))
        .child(div().flex_1().min_w(0).h_full().overflow_y_scrollbar().p(24)
          .child(div().max_w(1180).flex().flex_col().gap(20)
            .child(this.hero(t))
            .child(this.sectionPage(t)))));
  }

  sidebar(t) {
    return div().w(204).h_full().flex_none().flex().flex_col().gap(20).p(14).bg(t.surface ?? t.background)
      .border_r(1).border_color(t.border)
      .child(div().flex().items_center().gap(10).px(8).py(4)
        .child(div().w(32).h(32).rounded(9).bg(t.accent).text_color(t.accent_foreground ?? "#ffffff")
          .flex().items_center().justify_center().font_bold().child("UI"))
        .child(div().flex().flex_col()
          .child(div().text_sm().font_semibold().child("GPUI UI"))
          .child(div().text_xs().text_color(t.dim).child("component laboratory"))))
      .child(div().flex().flex_col().gap(4).children(SECTIONS.map((name, i) =>
        Button.new(`nav-${i}`)
          .w_full().h(34).px(10).gap(8).flex().items_center().rounded(7).text_sm().cursor_pointer()
          .selected(this.section === i)
          .bg(this.section === i ? t.selected : "#00000000")
          .text_color(this.section === i ? t.foreground : t.muted)
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click((_event, cx) => { this.section = i; cx.notify(); })
          .child(div().w(18).text_xs().text_color(this.section === i ? t.accent : t.dim).child(`0${i + 1}`))
          .child(name))))
      .child(div().flex_1())
      .child(div().px(8).py(10).rounded(9).bg(alpha(t.accent, 0.09)).border(1).border_color(alpha(t.accent, 0.18))
        .text_xs().text_color(t.muted).child("Every control is live. Click, type, hover, toggle, resize and open surfaces."));
  }

  hero(t) {
    return div().relative().overflow_hidden().rounded(14).p(22).bg(t.surface ?? t.background)
      .border(1).border_color(t.border).shadow_md()
      .child(div().absolute().top(-50).right(-20).w(220).h(220).rounded_full().bg(alpha(t.accent, 0.08)))
      .child(div().relative().flex().items_center().justify_between().gap(20)
        .child(div().flex().flex_col().gap(6)
          .child(div().text_xs().font_bold().text_color(t.accent).child("NATIVE UI PRIMITIVES"))
          .child(div().text_3xl().font_bold().child("Build interfaces with GPUI"))
          .child(div().max_w(650).text_sm().text_color(t.muted)
            .child("Semantic controls, flexible layout, retained text editing, layered surfaces and motion—all rendered natively.")))
        .child(this.button(t, "browse-forms", "Try a form", () => {}, "primary").tooltip("Switches to the Forms section")
          .on_click((_event, cx) => { this.section = 1; cx.notify(); })));
  }

  sectionPage(t) {
    if (this.section === 1) return this.forms(t);
    if (this.section === 2) return this.navigation(t);
    if (this.section === 3) return this.feedback(t);
    if (this.section === 4) return this.dataDisplay(t);
    if (this.section === 5) return this.agentLoaders(t);
    return this.overview(t);
  }

  overview(t) {
    return div().flex().flex_col().gap(18)
      .child(this.grid(t, [
        this.card(t, "button-card", "Buttons", "states, variants and tooltips", this.buttons(t)),
        this.card(t, "switch-card", "Switches", "compact binary settings", this.switchesCard(t)),
        this.card(t, "toggle-card", "Toggle group", "toolbar-style pressed buttons", this.toggleGroup(t)),
        this.card(t, "progress-card", "Progress", "determinate and animated values", this.progressCards(t)),
      ]))
      .child(this.card(t, "palette-card", "Control palette", "click any sample to move to its section",
        div().flex().flex_wrap().gap(10).children([
          this.metric(t, "Aa", "Text fields", "Forms", 1),
          this.metric(t, "Y", "File trees", "Navigation", 2),
          this.metric(t, "≡", "Accordions", "Navigation", 2),
          this.metric(t, "…", "Popovers", "Feedback", 3),
          this.metric(t, "▦", "Display cards", "Data", 4),
        ])));
  }

  forms(t) {
    return div().flex().flex_col().gap(18)
      .child(this.grid(t, [
        this.card(t, "profile-form", "Project settings", "retained input and textarea state",
          div().flex().flex_col().gap(14)
            .child(this.field(t, "Project name", this.form.name))
            .child(this.field(t, "Contact email", this.form.email))
            .child(div().flex().flex_col().gap(6)
              .child(this.label(t, "Notes", "Optional"))
              .child(Textarea.new(this.form.notes).h(88).p(10).rounded(8).border(1).border_color(t.input)
                .bg(t.background).text_color(t.foreground)))
            .child(div().flex().justify_end().gap(8)
              .child(this.button(t, "reset-form", "Reset", () => { this.form.name.set_value("GPUI playground"); this.form.email.set_value(""); this.form.notes.set_value(""); this.saved = false; }, "secondary"))
              .child(this.button(t, "save-form", this.saved ? "Saved" : "Save changes", (cx) => this.save(cx), "primary")))),
        this.card(t, "checks-form", "Preferences", "checkboxes, radios and switches",
          div().flex().flex_col().gap(18)
            .child(div().flex().flex_col().gap(8).child(this.label(t, "Notifications", ""))
              .children(["Push updates", "Weekly digest", "Product news"].map((label, i) =>
                this.checkbox(t, `check-${i}`, label, this.checks[i], (on, cx) => { this.checks[i] = on; cx.notify(); }))))
            .child(this.divider(t))
            .child(RadioGroup.new("provider").axis("vertical").flex().flex_col().gap(8).accessibility_label("Default git provider")
              .children(["GitHub", "GitLab", "Bitbucket"].map((label, i) =>
                this.radioButton(t, `provider-${i}`, label, this.radio === label, (cx) => { this.radio = label; cx.notify(); }))))
            .child(this.divider(t))
            .child(this.switchRow(t, "Alert me about failures", "alerts"))
            .child(this.switchRow(t, "Use compact spacing", "compact"))),
        this.card(t, "slider-form", "Volume", "dragging is retained by native slider state",
          div().flex().flex_col().gap(18)
            .child(div().flex().items_end().justify_between()
              .child(div().text_4xl().font_bold().child(String(this.volume)))
              .child(div().text_sm().text_color(t.dim).child("0–100")))
            .child(Slider.new(this.slider).w_full().child(
              SliderTrack.new(this.slider).flex().items_center().h(28).w_full().child(
                SliderIndicator.new(this.slider).relative().w_full().h(6).rounded_full().bg(alpha(t.foreground, 0.1))
                  .range_style((fill) => fill.rounded_full().bg(t.accent))
                  .child(SliderThumb.new(this.slider).size(17).rounded_full().bg(t.background).border(3).border_color(t.accent).ml(-8)))))
            .child(div().text_xs().text_color(t.dim).child("The thumb position comes from GPUI state on every frame; dragging never re-enters JavaScript."))),
        this.card(t, "preview-form", "Live form state", "values stay in view-owned retained state",
          div().rounded(10).p(14).bg(t.background).border(1).border_color(t.border).flex().flex_col().gap(10)
            .children([
              this.previewRow(t, "Name", this.form.name.value()),
              this.previewRow(t, "Email", this.form.email.value() || "Not set"),
              this.previewRow(t, "Provider", this.radio),
              this.previewRow(t, "Enabled checks", String(this.checks.filter(Boolean).length)),
              this.previewRow(t, "Volume", `${this.volume}%`),
            ])),
      ]));
  }

  navigation(t) {
    return div().flex().flex_col().gap(18)
      .child(this.grid(t, [
        this.card(t, "tree-card", "File tree", "folders and selected file states", this.fileTree(t)),
        this.card(t, "tabs-card", "Tabs", "semantic tab list with controlled selection",
          div().flex().flex_col().gap(16)
            .child(Tabs.new("sample-tabs").flex().gap(2).p(3).rounded(9).bg(alpha(t.foreground, 0.06))
              .children(["Code", "Preview", "History"].map((label, i) =>
                Tab.new(`sample-tab-${i}`).flex_1().h(30).rounded(6).flex().items_center().justify_center()
                  .text_sm().cursor_pointer().selected(this.tab === i).set_position(i + 1, 3)
                  .bg(this.tab === i ? t.surface : "#00000000").text_color(this.tab === i ? t.foreground : t.muted)
                  .on_click((_event, cx) => { this.tab = i; cx.notify(); }).child(label))))
            .child(div().h(150).rounded(9).p(16).bg(t.background).border(1).border_color(t.border)
              .font_family("monospace").text_sm().text_color(t.muted)
              .child(["// Code tab: native layout + event handlers", "Preview: the selected surface renders here.", "History: selection state is controlled by the mod."][this.tab ?? 0]))),
        this.card(t, "accordion-card", "Accordion", "semantic headings, triggers and regions", this.accordionCard(t)),
        this.card(t, "plans-card", "Plan selector", "radio cards for a single choice",
          RadioGroup.new("plans").flex().flex_col().gap(8).accessibility_label("Choose a plan")
            .children([
              ["Starter", "$0", "For personal experiments", false],
              ["Pro", "$18", "For active projects", true],
              ["Team", "$42", "For shared workspaces", false],
            ].map(([name, price, about, recommended], i) =>
              Radio.new(`plan-${i}`).checked(this.plan === name).on_change((_on, cx) => { this.plan = name; cx.notify(); })
                .w_full().p(12).rounded(9).border(1).border_color(this.plan === name ? t.accent : t.border)
                .bg(this.plan === name ? alpha(t.accent, 0.08) : "#00000000").cursor_pointer()
                .child(div().flex().items_center().gap(10)
                  .child(this.radioDot(t, this.plan === name))
                  .child(div().flex_1().flex().flex_col().gap(2)
                    .child(div().flex().items_center().gap(6).child(div().font_semibold().child(name))
                      .when(recommended, (el) => el.child(this.badge(t, "POPULAR", t.accent))))
                    .child(div().text_xs().text_color(t.muted).child(about)))
                  .child(div().font_bold().child(price)))))),
      ]));
  }

  feedback(t) {
    return div().flex().flex_col().gap(18)
      .child(this.grid(t, [
        this.card(t, "surfaces-card", "Dialogs & windows", "real Herdr overlays",
          div().flex().flex_col().gap(10)
            .child(this.surfaceButton(t, "Open modal dialog", "Centered and dimmed", "dialog", "dialog"))
            .child(this.surfaceButton(t, "Open popup", "Anchored near the pointer", "popup", "popup"))
            .child(this.surfaceButton(t, "Open floating window", "Draggable, persistent surface", "window", "window"))),
        this.card(t, "popover-card", "Popover", "press to open; outside press and Escape close",
          Popover.new("account-popover").anchor("bottom_left")
            .trigger(this.button(t, "popover-trigger", "Open account menu", () => {}, "secondary"))
            .content(div().w(230).rounded(10).p(6).bg(t.popover ?? t.surface).border(1).border_color(t.border).shadow_lg()
              .child(div().px(10).py(8).flex().flex_col().gap(2)
                .child(div().font_semibold().child("Ada Lovelace"))
                .child(div().text_xs().text_color(t.muted).child("ada@example.com")))
              .child(this.divider(t))
              .children(["Profile", "Preferences", "Keyboard shortcuts"].map((name) => div().h(30).px(10)
                .flex().items_center().rounded(6).text_sm().text_color(t.muted).cursor_pointer()
                .hover((s) => s.bg(t.hover).text_color(t.foreground))
                .child(name))))),
        this.card(t, "hover-card", "Hover cards & tooltips", "rest the pointer to reveal richer help",
          div().flex().items_center().gap(12)
            .child(HoverCard.new("profile-card").open_delay(350).close_delay(150).anchor("top_center")
              .trigger(this.button(t, "hover-trigger", "Hover: project owner", () => {}, "secondary"))
              .content(div().w(250).rounded(10).p(14).bg(t.popover ?? t.surface).border(1).border_color(t.border).shadow_lg()
                .child(div().flex().gap(12)
                  .child(this.avatar(t, "AL", 36))
                  .child(div().flex().flex_col().gap(4)
                    .child(div().font_semibold().child("Ada Lovelace"))
                    .child(div().text_xs().text_color(t.muted).child("Maintainer · 42 contributions"))))))
            .child(this.button(t, "tooltip-button", "?", () => {}, "icon")
              .tooltip("A native tooltip, clamped to the window edge"))),
        this.card(t, "notices-card", "Notifications", "toasts use the app's toast renderer",
          div().flex().flex_col().gap(10)
            .child(this.button(t, "success-toast", "Success toast", () => notify({ title: "Changes saved", body: "Your GPUI settings were updated.", level: "success" }), "primary"))
            .child(this.button(t, "warning-toast", "Warning toast", () => notify({ title: "Review required", body: "One field still needs attention.", level: "warning" }), "secondary"))),
      ]));
  }

  dataDisplay(t) {
    return div().flex().flex_col().gap(18)
      .child(div().flex().flex_wrap().gap(14)
        .child(this.statCard(t, "18.4k", "Downloads", "+12.5%", t.ansi2, "▁▂▃▃▄▅▇█"))
        .child(this.statCard(t, "1,284", "Active users", "+8.2%", t.accent, "▂▃▂▄▅▄▆█"))
        .child(this.statCard(t, "99.98%", "Uptime", "30 days", t.ansi13 ?? t.accent, "▆▆▇▇▆▇█▇"))
        .child(this.statCard(t, "4.8 / 5", "Satisfaction", "248 reviews", t.ansi11 ?? t.accent, "▂▄▃▅▆▅▇█")))
      .child(this.grid(t, [
        this.card(t, "profile-card", "Profile card", "avatar, badge and action rows",
          div().flex().flex_col().items_center().gap(12).py(6)
            .child(div().relative()
              .child(this.avatar(t, "AL", 64))
              .child(div().absolute().right(0).bottom(0).w(14).h(14).rounded_full().bg(t.ansi2).border(2).border_color(t.surface)))
            .child(div().flex().flex_col().items_center().gap(3)
              .child(div().text_lg().font_bold().child("Ada Lovelace"))
              .child(div().text_sm().text_color(t.muted).child("Interface engineer")))
            .child(this.badge(t, "PRO MEMBER", t.accent))
            .child(div().flex().gap(8)
              .child(this.button(t, "message-user", "Message", () => {}, "primary"))
              .child(this.button(t, "follow-user", "Follow", () => {}, "secondary")))),
        this.card(t, "activity-card", "Activity card", "timeline, badges and relative time",
          div().flex().flex_col().gap(0).children([
            ["◉", "Created a new workspace", "2m ago", t.accent],
            ["↗", "Published GPUI components", "18m ago", t.ansi2],
            ["✓", "Merged pull request #284", "1h ago", t.ansi13 ?? t.accent],
            ["•", "Invited a collaborator", "Yesterday", t.dim],
          ].map(([icon, label, when, color], i) =>
            div().flex().gap(10).pb(i === 3 ? 0 : 14)
              .child(div().relative().w(24).flex_none().flex().flex_col().items_center()
                .child(div().w(22).h(22).rounded_full().bg(alpha(color, 0.14)).text_color(color)
                  .flex().items_center().justify_center().text_xs().child(icon))
                .when(i < 3, (el) => el.child(div().w(1).flex_1().bg(t.border))))
              .child(div().flex_1().min_w(0).flex().flex_col().gap(2)
                .child(div().text_sm().font_medium().child(label))
                .child(div().text_xs().text_color(t.dim).child(when)))))),
        this.card(t, "pricing-card", "Compact pricing", "elevated card with feature list",
          div().relative().flex().flex_col().gap(14)
            .child(this.badge(t, "RECOMMENDED", t.accent))
            .child(div().flex().items_end().gap(4)
              .child(div().text_3xl().font_bold().child("$18"))
              .child(div().pb(3).text_sm().text_color(t.muted).child("/ month")))
            .child(div().flex().flex_col().gap(7).children([
              "Unlimited projects",
              "Native component library",
              "Live collaboration",
              "Priority support",
            ].map((feature) => div().flex().items_center().gap(8).text_sm()
              .child(div().text_color(t.ansi2).child("✓")).child(feature))))
            .child(this.button(t, "start-trial", "Start a trial", () => {}, "primary"))),
      ]));
  }

  agentLoaders(t) {
    return div().flex().flex_col().gap(16)
      .child(this.card(t, "loader-agent-preview", "Agent row preview", "click any sample below to replace this 12 px working indicator",
        div().w(330).rounded(8).border(1).border_color(t.border).bg(t.surface ?? t.background).p(10)
          .flex().flex_col().gap(8)
          .child(div().flex().items_center().gap(7)
            .child(div().text_xs().font_bold().text_color(t.working).child("Working"))
            .child(div().w(7).h(7).rounded_full().bg(alpha(t.working, 0.22)))
            .child(div().flex_1().text_xs().text_color(t.dim).child("2 agents")))
          .child(div().h(26).flex().items_center().gap(7).px(6).rounded(5).bg(t.background)
            .child(this.loaderIcon(t, this.loaderPreview))
            .child(div().text_sm().text_color(t.foreground).child("Visual polish pass"))
            .child(div().ml_auto().text_xs().text_color(t.dim).child("1m"))
            .child(div().text_xs().text_color(t.dim).child(LOADER_NAMES[this.loaderPreview])))))
      .child(div().flex().items_center().justify_between().gap(16)
        .child(div().flex().flex_col().gap(2)
          .child(div().text_lg().font_bold().child("100 agent-sized loaders"))
          .child(div().text_xs().text_color(t.dim).child("All examples are 12–14 logical px and use native frames, loops and springs.")))
        .child(this.badge(t, "12 PX TARGET", t.working)))
      .child(div().flex().flex_wrap().gap(8).children(LOADER_NAMES.map((name, index) =>
        div().id(`loader-sample-${index}`).w(138).h(72).rounded(9).p(9)
          .border(1).border_color(this.loaderPreview === index ? t.working : t.border)
          .bg(this.loaderPreview === index ? alpha(t.working, 0.08) : t.surface ?? t.background)
          .cursor_pointer().hover((style) => style.border_color(alpha(t.working, 0.55)).bg(alpha(t.working, 0.05)))
          .on_click((_event, cx) => { this.loaderPreview = index; cx.notify(); })
          .child(div().flex().items_center().gap(9)
            .child(div().w(22).h(22).rounded(6).bg(alpha(t.working, 0.1))
              .flex().items_center().justify_center().child(this.loaderIcon(t, index)))
            .child(div().min_w(0).flex_1().truncate().text_xs().font_medium().child(name)))
          .child(div().mt(5).text_xs().font_family("monospace").text_color(t.dim)
            .child(`${String(index + 1).padStart(2, "0")}  ${index < 20 ? "frames" : index < 40 ? "motion" : index < 70 ? "pulse" : "grid"}`)))));
  }

  loaderIcon(t, index) {
    const color = index === 18 || index === 43 ? (t.ansi11 ?? t.working) : t.working;
    const period = 620 + (index % 7) * 110;
    if (index < 20) {
      return div().w(14).h(14).flex().items_center().justify_center().text_xs()
        .font_family("monospace").text_color(color).frames(GLYPHS[index], 70 + (index % 5) * 15);
    }
    if (index < 25) {
      const dots = index === 20 ? 2 : index === 21 ? 3 : index === 22 ? 4 : index === 23 ? 3 : 5;
      return div().relative().w(14).h(14).children(Array.from({ length: dots }, (_, i) =>
        div().absolute().w(3).h(3).rounded_full().bg(color)
          .left(1 + Math.cos((i / dots) * Math.PI * 2) * 4.5)
          .top(1 + Math.sin((i / dots) * Math.PI * 2) * 4.5)
          .loop("opacity", { from: 0.15, to: 1, period: period, delay: i * (period / dots) })));
    }
    if (index < 30) {
      const bars = index === 25 ? 3 : index === 26 ? 4 : index === 27 ? 5 : index === 28 ? 2 : 3;
      return div().w(14).h(14).flex().items_end().justify_center().gap(1).children(
        Array.from({ length: bars }, (_, i) =>
          div().w(Math.max(2, Math.floor(11 / bars))).rounded(1).bg(color)
            .loop("height", { from: 3, to: 13 - (i % 2) * 3, period: 470 + i * 90, easing: "ease-in-out" })));
    }
    if (index < 35) {
      const dots = index === 30 ? 3 : index === 31 ? 4 : index === 32 ? 5 : index === 33 ? 2 : 4;
      return div().w(14).h(14).relative().children(Array.from({ length: dots }, (_, i) =>
        div().absolute().w(3).h(3).rounded_full().bg(color).left(i * (11 / Math.max(1, dots - 1)))
          .top(6).loop("top", { from: 9, to: 1, period: 520 + (index - 30) * 80, delay: i * 70, easing: "ease-in-out" })
          .loop("opacity", { from: 0.3, to: 1, period: 520 + (index - 30) * 80, delay: i * 70 })));
    }
    if (index < 40) {
      const tall = index === 37 || index === 39;
      return div().relative().w(14).h(14).rounded(tall ? 5 : 2).overflow_hidden()
        .child(div().absolute().top(tall ? 5 : 6).w(5).h(tall ? 4 : 2).rounded(1).bg(color)
          .loop("left", { from: -5, to: 14, period, easing: "linear" }))
        .when(index === 36 || index === 38, (element) => element.child(
          div().absolute().left(0).top(0).w(2).h(14).bg(alpha(color, 0.45))
            .loop("opacity", { from: 0.15, to: 0.8, period: period * 0.7 }),
        ));
    }
    if (index < 45) {
      const rings = index === 40 ? 1 : index === 41 ? 2 : index === 42 ? 1 : 2;
      return div().relative().w(14).h(14).flex().items_center().justify_center()
        .children(Array.from({ length: rings }, (_, i) =>
          div().absolute().rounded_full().border(1).border_color(color)
            .w(4).h(4).loop("width", { from: 2, to: 13 - i, period: period + i * 240, easing: "ease-out" })
            .loop("height", { from: 2, to: 13 - i, period: period + i * 240, easing: "ease-out" })
            .loop("opacity", { from: 0.95, to: 0.05, period: period + i * 240, easing: "ease-out" })));
    }
    if (index < 50) return div().relative().w(14).h(14).flex().items_center().justify_center()
      .children((index === 45 ? [0, 1, 2] : index === 46 ? [0, 1, 2, 3] : index === 47 ? [0, 1] : [0])
        .map((i) => div().w(3).h(3).rounded(index === 48 ? 0 : 1).bg(color)
          .loop("opacity", { from: 0.15, to: 1, period: period + i * 90, easing: "ease-in-out" })
          .loop(index === 49 ? "height" : "top", { from: index === 49 ? 2 : 0, to: index === 49 ? 12 : -3, period, easing: "ease-in-out" })));
    const creative = index - 50;
    if (creative === 0) {
      return div().relative().w(14).h(14).children(Array.from({ length: 6 }, (_, i) =>
        div().absolute().left(6).top(6).w(2).h(2).rounded_full().bg(i % 2 ? t.ansi11 ?? color : color)
          .loop("left", { from: 6, to: 6 + Math.cos(i * Math.PI / 3) * 6, period: 850, easing: "ease-out" })
          .loop("top", { from: 6, to: 6 + Math.sin(i * Math.PI / 3) * 6, period: 850, easing: "ease-out" })
          .loop("opacity", { from: 1, to: 0, period: 850, easing: "ease-out" })));
    }
    if (creative === 1) {
      return div().relative().w(14).h(14)
        .child(div().absolute().top(3).w(4).h(4).rounded_full().bg(t.ansi11 ?? color)
          .loop("left", { from: -4, to: 14, period: 900, easing: "ease-in" })
          .loop("top", { from: 9, to: 2, period: 900, easing: "ease-out" }))
        .child(div().absolute().top(8).w(7).h(1).bg(alpha(color, 0.55))
          .loop("left", { from: -8, to: 13, period: 900, easing: "ease-in" }));
    }
    if (creative === 2) {
      return div().w(14).h(14).relative()
        .child(div().absolute().left(5).top(2).w(4).h(10).rounded_full().bg(color)
          .loop("opacity", { from: 0.65, to: 1, period: 380 }))
        .children([0, 1].map((side) =>
          div().absolute().top(3 + side).w(5).h(7).rounded_full().bg(alpha(t.ansi13 ?? color, 0.85))
            .left(side ? 8 : 1).loop(side ? "width" : "height", { from: 3, to: 6, period: 380, easing: "ease-in-out" })));
    }
    if (creative === 3) {
      return div().w(14).h(14).flex().items_center().justify_center().text_xs().font_family("monospace")
        .text_color(t.blocked).frames(["♡", "♥", "♥", "♡"], 180);
    }
    if (creative === 4) {
      return div().w(14).h(14).relative()
        .child(div().absolute().left(5).w(4).h(9).rounded_t_full().bg(color)
          .loop("top", { from: 5, to: 0, period: 900, easing: "ease-out" }))
        .child(div().absolute().left(6).bottom(0).w(2).bg(t.ansi11 ?? color)
          .loop("height", { from: 1, to: 6, period: 180, easing: "ease-in-out" }));
    }
    if (creative === 5) {
      return div().relative().w(14).h(14)
        .child(div().absolute().top(2).left(1).w(12).h(5).rounded_full().bg(alpha(color, 0.75)))
        .children([2, 7, 11].map((x, i) =>
          div().absolute().left(x).top(8).w(2).h(2).rounded_full().bg(color)
            .loop("top", { from: 7, to: 13, period: 480, delay: i * 110 })));
    }
    if (creative === 6) {
      return div().w(14).h(14).flex().items_center().justify_center().text_color(t.ansi11 ?? color)
        .text_base().font_bold().loop("opacity", { from: 0.2, to: 1, period: 180 }).child("ϟ");
    }
    if (creative === 7) {
      return div().relative().w(14).h(14).rounded_full().border(1).border_color(alpha(color, 0.35))
        .child(div().absolute().left(5).top(5).w(4).h(4).rounded_full().bg(t.ansi11 ?? color))
        .child(div().absolute().left(0).top(5).w(3).h(3).rounded_full().bg(color)
          .loop("left", { from: 0, to: 11, period: 760, easing: "linear" })
          .loop("top", { from: 5, to: 0, period: 760, easing: "ease-in-out" }));
    }
    if (creative === 8) {
      return div().relative().w(14).h(14).overflow_hidden()
        .child(div().absolute().w(4).h(4).rounded_full().bg(color)
          .loop("left", { from: -4, to: 14, period: 700, easing: "ease-in-out" })
          .loop("top", { from: 9, to: 1, period: 700, easing: "ease-in-out" }))
        .children([0, 1, 2].map((i) => div().absolute().w(2).h(2).rounded_full().bg(alpha(color, 0.5 - i * 0.12))
          .loop("left", { from: -8 - i * 3, to: 10 - i * 3, period: 700, easing: "ease-in-out" })
          .loop("top", { from: 11 + i, to: 3 + i, period: 700, easing: "ease-in-out" })));
    }
    if (creative === 9) {
      return div().w(14).h(14).rounded_full().border(1).border_color(color).relative()
        .child(div().absolute().left(3).top(4).w(2).h(2).rounded_full().bg(color))
        .child(div().absolute().right(3).top(4).w(2).h(2).rounded_full().bg(color).loop("height", { from: 2, to: 0, period: 900 }))
        .child(div().absolute().left(4).top(9).w(6).h(2).rounded_b_full().border_b(1).border_color(color));
    }
    if (creative === 10) {
      return div().w(14).h(14).rounded(3).border(1).border_color(color).relative()
        .child(div().absolute().left(2).top(4).w(3).h(3).rounded(1).bg(color).loop("opacity", { from: 0.2, to: 1, period: 520 }))
        .child(div().absolute().right(2).top(4).w(3).h(3).rounded(1).bg(color).loop("opacity", { from: 1, to: 0.2, period: 520 }))
        .child(div().absolute().left(4).bottom(2).w(6).h(1).bg(color));
    }
    if (creative === 11) {
      return div().relative().w(14).h(14).rounded(2).border(1).border_color(alpha(color, 0.4))
        .children([3, 7, 11].map((left) => div().absolute().left(left).top(5).w(2).h(2).rounded_full().bg(alpha(color, 0.35))
          .loop("opacity", { from: 0.1, to: 0.8, period: 420 })))
        .child(div().absolute().top(4).w(6).h(6).rounded_r_full().bg(t.ansi11 ?? color)
          .loop("left", { from: -1, to: 9, period: 800, easing: "linear" }));
    }
    if (creative === 12) {
      return div().relative().w(14).h(14)
        .child(div().absolute().left(3).w(8).h(8).rounded_full().bg(color).shadow_sm()
          .loop("top", { from: 0, to: 6, period: 520, easing: "ease-in" }))
        .child(div().absolute().left(3).bottom(0).w(8).h(2).rounded_full().bg(alpha(color, 0.45))
          .loop("width", { from: 4, to: 9, period: 520, easing: "ease-in" }));
    }
    if (creative === 13) {
      return div().relative().w(14).h(14).rounded(2).border(1).border_color(alpha(color, 0.4))
        .child(div().absolute().w(3).h(3).rounded_full().bg(t.ansi11 ?? color)
          .loop("left", { from: 1, to: 10, period: 470, easing: "ease-in-out" })
          .loop("top", { from: 9, to: 1, period: 670, easing: "ease-in-out" }))
        .child(div().absolute().left(9).bottom(1).w(3).h(3).bg(color));
    }
    if (creative === 14) {
      return div().relative().w(14).h(14).children(Array.from({ length: 6 }, (_, i) =>
        div().absolute().left(i % 2 ? 7 : 2).top(i * 2).w(5).h(2).rounded_full().bg(i % 2 ? t.ansi13 ?? color : color)
          .loop("left", { from: i % 2 ? 7 : 2, to: i % 2 ? 2 : 7, period: 620, easing: "ease-in-out" })));
    }
    if (creative === 15) {
      return div().relative().w(14).h(14)
        .children([0, 1, 2].map((i) => div().absolute().left(4 + i * 2).bottom(5 + i * 2).w(2).h(2)
          .rounded_full().bg(alpha(color, 0.35 + i * 0.2))
          .loop("opacity", { from: 0.05, to: 0.7, period: 900, delay: i * 160 })));
    }
    if (creative === 16) {
      return div().w(14).h(14).flex().items_center().gap(2)
        .child(div().text_xs().font_family("monospace").text_color(color).child(">_"))
        .child(div().w(2).h(10).bg(color).loop("opacity", { from: 0, to: 1, period: 520 }));
    }
    if (creative === 17) {
      return div().relative().w(14).h(14)
        .child(div().absolute().left(1).bottom(1).w(10).h(1).bg(color)
          .loop("top", { from: 11, to: 1, period: 720, easing: "ease-out" }))
        .child(div().absolute().right(1).top(1).w(4).h(4).text_xs().text_color(t.ansi11 ?? color)
          .loop("opacity", { from: 0.2, to: 1, period: 520 }).child("✦"));
    }
    if (creative === 18) {
      return div().relative().w(14).h(14)
        .child(div().absolute().left(2).top(2).w(8).h(8).rounded_full().border(1).border_color(color)
          .bg(alpha(t.ansi13 ?? color, 0.45))
          .loop("width", { from: 6, to: 10, period: 520, easing: "ease-in-out" })
          .loop("height", { from: 6, to: 10, period: 520, easing: "ease-in-out" }))
        .children([[0, 0], [11, 1], [2, 11], [10, 10]].map(([x, y], i) =>
          div().absolute().left(x).top(y).w(2).h(2).rounded_full().bg([color, t.ansi11 ?? color, t.ansi13 ?? color, t.ansi2][i])
            .loop("opacity", { from: 0.1, to: 1, period: 300 + i * 90 })));
    }
    if (creative === 19) return div().relative().w(14).h(14).overflow_hidden()
      .children([0, 1, 2].map((i) => div().absolute().left(-2).top(2 + i * 4).w(18).h(2).rounded_full()
        .bg(i === 0 ? color : i === 1 ? alpha(t.ansi13 ?? color, 0.7) : alpha(t.ansi2, 0.65))
        .loop("left", { from: -3 - i, to: 1 + i, period: 760 + i * 90, easing: "ease-in-out" })
        .loop("opacity", { from: 0.25, to: 0.9, period: 760 + i * 90 })));
    return this.gridLoader(t, index, color);
  }

  gridLoader(t, index, color) {
    const variant = index - 70;
    const large = variant >= 20;
    const cols = large ? 4 : 3;
    const rows = variant < 5 && !large ? 2 : cols;
    const size = large ? 2.25 : 3;
    const gap = 1;
    const count = cols * rows;
    const paths = {
      0: [0, 1, 2, 3, 4, 5],
      1: [0, 3, 1, 4, 2, 5],
      2: [0, 1, 2, 5, 4, 3],
      3: [5, 4, 3, 0, 1, 2],
      4: [0, 2, 3, 5],
      5: [0, 1, 2, 5, 8, 7, 6, 3, 4],
      6: [0, 3, 6, 7, 8, 5, 2, 1, 4],
      7: [0, 2, 6, 8, 1, 3, 5, 7, 4],
      8: [4, 1, 3, 5, 7, 0, 2, 6, 8],
      9: [0, 4, 8, 2, 6, 1, 5, 7, 3],
      10: [8, 4, 0, 6, 2, 7, 5, 3, 1],
      11: [0, 2, 4, 6, 8, 1, 3, 5, 7],
      12: [0, 3, 6, 1, 4, 7, 2, 5, 8],
      13: [0, 1, 2, 5, 8, 7, 6, 3, 4],
      14: [4, 0, 2, 8, 6, 1, 3, 5, 7],
      15: [4, 4, 0, 8, 2, 6, 1, 7, 3, 5],
      16: [2, 5, 8, 1, 4, 7, 0, 3, 6],
      17: [0, 7, 4, 1, 8, 5, 2, 6, 3],
      18: [0, 1, 5, 4, 8, 7, 3, 2, 6],
      19: [0, 8, 6, 2, 4, 1, 7, 3, 5],
      20: [0, 1, 2, 3, 7, 11, 15, 14, 13, 12, 8, 4, 5, 6, 10, 9],
      21: [5, 9, 6, 10, 1, 4, 11, 14, 0, 3, 12, 15, 2, 7, 8, 13],
      22: [0, 1, 2, 3, 7, 11, 15, 14, 13, 12, 8, 4],
      23: [0, 4, 1, 5, 2, 6, 3, 7, 11, 8, 12, 9, 13, 10, 14, 15],
      24: [5, 6, 9, 10, 1, 4, 2, 7, 8, 11, 13, 14, 0, 3, 12, 15],
      25: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
      26: [0, 2, 5, 7, 8, 10, 13, 15, 1, 4, 6, 11, 14, 12, 9, 3],
      27: [0, 3, 12, 15, 1, 2, 4, 8, 7, 11, 13, 14, 5, 6, 9, 10],
      28: [5, 6, 9, 10, 1, 2, 4, 7, 8, 11, 13, 14, 0, 3, 12, 15],
      29: [0, 5, 15, 10, 3, 6, 12, 9, 1, 7, 14, 8, 4, 2, 13, 11],
    };
    const sequence = paths[variant] ?? Array.from({ length: count }, (_, i) => i);
    const originX = (14 - (cols * size + (cols - 1) * gap)) / 2;
    const originY = (14 - (rows * size + (rows - 1) * gap)) / 2;
    const trail = large ? 4 : variant === 11 || variant === 14 ? 2 : 3;
    const frameMs = 58 + (variant % 5) * 10;
    return div().relative().w(14).h(14).children(Array.from({ length: count }, (_, cell) => {
      const order = sequence.indexOf(cell);
      const cellColor = variant === 10 || variant === 28
        ? (cell % 2 ? t.ansi13 ?? color : color)
        : variant === 29 ? [color, t.ansi11 ?? color, t.ansi13 ?? color, t.ansi2][cell % 4] : color;
      const frames = Array.from({ length: sequence.length * 2 }, (_, frame) => {
        if (order < 0) return "";
        const phase = frame % sequence.length;
        const step = (phase - order + sequence.length) % sequence.length;
        return step === 0 ? "■" : step > 0 && step < trail ? "▪" : "";
      });
      return div().absolute().w(size).h(size).rounded(0.65).bg(alpha(cellColor, 0.14))
        .left(originX + (cell % cols) * (size + gap))
        .top(originY + Math.floor(cell / cols) * (size + gap))
        .overflow_hidden().flex().items_center().justify_center()
        .child(div().w(size).h(size).flex().items_center().justify_center()
          .font_family("monospace").text_size(large ? 3 : 4).text_color(cellColor)
          .frames(frames, frameMs));
    }));
  }

  buttons(t) {
    return div().flex().flex_col().gap(12)
      .child(div().flex().flex_wrap().gap(8)
        .child(this.button(t, "primary-button", "Primary", () => {}, "primary"))
        .child(this.button(t, "secondary-button", "Secondary", () => {}, "secondary"))
        .child(this.button(t, "ghost-button", "Ghost", () => {}, "ghost"))
        .child(this.button(t, "danger-button", "Delete", () => {}, "danger")))
      .child(div().flex().items_center().gap(8)
        .child(this.button(t, "icon-button", "＋", () => {}, "icon").tooltip("Add an item"))
        .child(Button.new("disabled-button").h(32).px(12).rounded(7).bg(alpha(t.foreground, 0.08))
          .text_sm().text_color(t.dim).disabled(true).child("Disabled"))
        .child(Button.new("loading-button").h(32).px(12).rounded(7).bg(t.raised).text_sm()
          .text_color(t.muted).child("•••  Loading")));
  }

  switchesCard(t) {
    return div().flex().flex_col().gap(14)
      .child(this.switchRow(t, "Desktop alerts", "alerts"))
      .child(this.switchRow(t, "Compact layout", "compact"))
      .child(div().text_xs().text_color(t.dim).child("Switches announce their checked state and expose keyboard activation."));
  }

  toggleGroup(t) {
    const choices = [["bold", "B"], ["italic", "I"], ["underline", "U"]];
    return ToggleGroup.new("formatting").flex().gap(6).axis("horizontal")
      .children(choices.map(([key, label]) => {
        const on = this.toggles.includes(key);
        return Toggle.new(`toggle-${key}`).w(34).h(34).rounded(7).flex().items_center().justify_center()
          .cursor_pointer().pressed(on).bg(on ? t.accent : alpha(t.foreground, 0.06))
          .text_color(on ? (t.accent_foreground ?? "#ffffff") : t.muted).font_bold()
          .accessibility_label(label === "B" ? "Bold" : label === "I" ? "Italic" : "Underline")
          .on_change((pressed, cx) => {
            this.toggles = pressed ? [...this.toggles, key] : this.toggles.filter((item) => item !== key);
            cx.notify();
          }).child(label);
      }));
  }

  progressCards(t) {
    return div().flex().flex_col().gap(12)
      .child(this.progress(t, "progress-upload", 76, "Upload", false))
      .child(this.progress(t, "progress-sync", 42, "Sync", true));
  }

  fileTree(t) {
    const row = (id, depth, name, type, selected = false) => div().id(`tree-${id}`).h(28).pl(8 + depth * 18).pr(8)
      .flex().items_center().gap(7).rounded(6).text_sm().cursor_pointer()
      .bg(selected ? t.selected : "#00000000").text_color(selected ? t.foreground : t.muted)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_event, cx) => { this.folder = id; cx.notify(); })
      .child(div().w(12).text_xs().text_color(type === "folder" ? t.accent : t.dim)
        .child(type === "folder" ? (this.expanded[id] ? "▼" : "▶") : "·"))
      .child(div().text_xs().text_color(type === "folder" ? t.ansi11 ?? t.accent : t.dim).child(type === "folder" ? "■" : "□"))
      .child(name);
    return div().rounded(10).p(7).bg(t.background).border(1).border_color(t.border).flex().flex_col().gap(1)
      .child(row("project", 0, "gpui-playground", "folder", this.folder === "project").on_click((_event, cx) => {
        this.expanded.src = !this.expanded.src; this.folder = "project"; cx.notify();
      }))
      .when(this.expanded.src, (el) => el
        .child(row("src", 1, "src", "folder", this.folder === "src").on_click((_event, cx) => {
          this.expanded.components = !this.expanded.components; this.folder = "src"; cx.notify();
        }))
        .when(this.expanded.components, (tree) => tree
          .child(row("components", 2, "components", "folder", this.folder === "components"))
          .child(row("button", 3, "button.js", "file", this.folder === "button"))
          .child(row("dialog", 3, "dialog.js", "file", this.folder === "dialog")))
        .child(row("main", 2, "main.js", "file", this.folder === "main")))
      .child(row("package", 1, "package.json", "file", this.folder === "package"))
      .child(row("readme", 1, "README.md", "file", this.folder === "readme"));
  }

  accordionCard(t) {
    const entries = [
      ["controls", "Which controls are real?", "Checkbox, Switch, Radio, Toggle, Tabs, Slider and Progress use GPUI Base primitives with their semantic roles and keyboard behavior."],
      ["surfaces", "How are surfaces layered?", "Popover and HoverCard own their native positioning and dismissal. Herdr overlays add full dialogs, popups and windows."],
      ["styling", "Who owns the visual style?", "Base controls are intentionally unstyled. The mod draws sizes, colors, borders, spacing, selected states and motion."],
    ];
    return Accordion.new("capabilities").flex().flex_col().gap(6).children(entries.map(([id, title, body]) =>
      AccordionItem.new().open(this.accordion === id)
        .header(AccordionHeader.new(
          AccordionTrigger.new(`accordion-${id}`).w_full().h(40).px(10).rounded(8)
            .flex().items_center().justify_between().cursor_pointer().text_sm().font_medium()
            .bg(this.accordion === id ? t.selected : "#00000000")
            .hover((s) => s.bg(t.hover))
            .on_change((open, cx) => { this.accordion = open ? id : null; cx.notify(); })
            .child(title).child(div().text_color(t.dim).child(this.accordion === id ? "−" : "+")),
        ).aria_level(3))
        .panel(AccordionPanel.new().px(12).py(10).text_sm().text_color(t.muted).child(body))));
  }

  dialog(t) {
    const p = props() ?? {};
    return div().size_full().flex().flex_col().bg(t.surface ?? t.background).text_color(t.foreground).p(20).gap(18)
      .child(div().flex().items_start().justify_between().gap(20)
        .child(div().flex().flex_col().gap(5)
          .child(div().text_lg().font_bold().child("Publish this component?"))
          .child(div().text_sm().text_color(t.muted).child("It will become available to every space in this Herdr app.")))
        .child(this.button(t, "dialog-close", "×", () => closeOverlay(p.overlay), "icon")))
      .child(div().rounded(9).p(12).bg(t.background).border(1).border_color(t.border)
        .child(div().text_sm().text_color(t.muted).child("The component has 4 interactive controls, 2 input states and no external dependencies.")))
      .child(div().flex().justify_end().gap(8)
        .child(this.button(t, "dialog-cancel", "Cancel", () => closeOverlay(p.overlay), "secondary"))
        .child(this.button(t, "dialog-confirm", "Publish component", () => {
          closeOverlay(p.overlay);
          notify({ title: "Component published", level: "success" });
        }, "primary")));
  }

  popup(t) {
    const p = props() ?? {};
    return div().size_full().bg(t.popover ?? t.surface).text_color(t.foreground).p(14).flex().flex_col().gap(10)
      .child(div().font_semibold().child("Quick action popup"))
      .child(div().text_sm().text_color(t.muted).child("Popups are positioned near the pointer and dismiss on Escape or outside press."))
      .child(this.button(t, "popup-done", "Got it", () => closeOverlay(p.overlay), "primary"));
  }

  floatingWindow(t) {
    const p = props() ?? {};
    return div().size_full().bg(t.surface ?? t.background).text_color(t.foreground).flex().flex_col()
      .on_mouse_down("left", (_event, cx) => {})
      .child(div().h(42).px(14).flex().items_center().justify_between().border_b(1).border_color(t.border)
        .child(div().font_semibold().text_sm().child("GPUI floating window"))
        .child(div().cursor_pointer().text_color(t.dim).tooltip("Close")
          .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
          .on_click(() => closeOverlay(p.overlay)).child("×")))
      .child(div().flex_1().p(18).flex().flex_col().gap(14)
        .child(div().text_sm().text_color(t.muted).child("Drag the title area to move this window. Controls stop their own press from moving it."))
        .child(this.card(t, "window-inner-card", "Window-local state", "a separate mod copy, a persistent position",
          div().flex().items_center().gap(10)
            .child(this.checkbox(t, "window-pin", "Keep above the layout", false, (_on, cx) => cx.notify()))
            .child(this.button(t, "window-action", "Notify", () => notify({ title: "Hello from the floating window", level: "info" }), "primary")))));
  }

  card(t, id, title, subtitle, body) {
    return div().id(id).flex_1().min_w(300).rounded(12).p(16).bg(t.surface ?? t.background)
      .border(1).border_color(t.border).shadow_md().flex().flex_col().gap(14)
      .child(div().flex().flex_col().gap(3)
        .child(div().text_sm().font_semibold().child(title))
        .child(div().text_xs().text_color(t.dim).child(subtitle)))
      .child(body);
  }

  grid(t, cards) {
    return div().flex().flex_wrap().gap(14).children(cards);
  }

  button(t, id, label, action, variant = "secondary") {
    const primary = variant === "primary", danger = variant === "danger", ghost = variant === "ghost", icon = variant === "icon";
    const bg = primary ? t.accent : danger ? alpha(t.blocked, 0.12) : ghost ? "#00000000" : t.raised ?? alpha(t.foreground, 0.06);
    const color = primary ? (t.accent_foreground ?? "#ffffff") : danger ? t.blocked : t.foreground;
    return Button.new(id).h(32).px(icon ? 8 : 12).min_w(icon ? 32 : 0).rounded(7).flex().items_center().justify_center()
      .text_sm().font_medium().cursor_pointer().bg(bg).text_color(color)
      .when(variant !== "ghost", (el) => el.border(1).border_color(primary ? t.accent : danger ? alpha(t.blocked, 0.35) : t.border))
      .hover((s) => s.opacity(0.85)).on_click((_event, cx) => action(cx)).child(label);
  }

  checkbox(t, id, label, checked, action) {
    return Checkbox.new(id).checked(checked).on_change(action).flex().items_center().gap(9).cursor_pointer()
      .child(div().w(17).h(17).rounded(5).border(1).border_color(checked ? t.accent : t.input)
        .bg(checked ? t.accent : t.background).flex().items_center().justify_center()
        .text_xs().font_bold().text_color(t.accent_foreground ?? "#ffffff").child(checked ? "✓" : ""))
      .child(div().text_sm().text_color(t.muted).child(label));
  }

  radioButton(t, id, label, checked, action) {
    return Radio.new(id).checked(checked).on_change((_on, cx) => action(cx)).flex().items_center().gap(9).cursor_pointer()
      .child(this.radioDot(t, checked))
      .child(div().text_sm().text_color(t.muted).child(label));
  }

  radioDot(t, checked) {
    return div().w(17).h(17).rounded_full().border(1).border_color(checked ? t.accent : t.input)
      .flex().items_center().justify_center()
      .child(div().w(7).h(7).rounded_full().bg(checked ? t.accent : "#00000000"));
  }

  switchRow(t, label, key) {
    const on = this.switches[key];
    return div().flex().items_center().justify_between().gap(12)
      .child(div().text_sm().text_color(t.muted).child(label))
      .child(Switch.new(`switch-${key}`).checked(on).w(40).h(23).rounded_full().p(3).cursor_pointer()
        .bg(on ? t.accent : alpha(t.foreground, 0.12))
        .on_change((checked, cx) => { this.switches[key] = checked; cx.notify(); })
        .child(div().id(`switch-knob-${key}`).w(17).h(17).rounded_full().bg("#ffffff").shadow_sm()
          .left(on ? 17 : 0).spring("left", { response: 260, damping: 0.68 })));
  }

  field(t, label, state) {
    return div().flex().flex_col().gap(6)
      .child(this.label(t, label, ""))
      .child(Input.new(state).h(34).px(10).rounded(8).border(1).border_color(t.input)
        .bg(t.background).text_color(t.foreground));
  }

  label(t, title, aside) {
    return div().flex().items_center().justify_between()
      .child(div().text_xs().font_semibold().text_color(t.muted).child(title))
      .child(div().text_xs().text_color(t.dim).child(aside));
  }

  divider(t) {
    return div().h(1).w_full().bg(t.border);
  }

  badge(t, label, color) {
    return div().px(7).py(3).rounded_full().bg(alpha(color, 0.12)).text_xs().font_semibold().text_color(color).child(label);
  }

  avatar(t, label, size) {
    return div().w(size).h(size).rounded_full().bg(alpha(t.accent, 0.16)).border(1).border_color(alpha(t.accent, 0.25))
      .flex().items_center().justify_center().font_bold().text_color(t.accent).child(label);
  }

  metric(t, symbol, title, section, index) {
    return div().id(`metric-${index}-${title}`).w(190).p(12).rounded(10).border(1).border_color(t.border)
      .bg(t.background).cursor_pointer().hover((s) => s.border_color(alpha(t.accent, 0.6)).bg(alpha(t.accent, 0.05)))
      .on_click((_event, cx) => { this.section = index; cx.notify(); })
      .child(div().flex().items_center().gap(10)
        .child(div().w(30).h(30).rounded(8).bg(alpha(t.accent, 0.12)).text_color(t.accent)
          .flex().items_center().justify_center().font_bold().child(symbol))
        .child(div().flex().flex_col().gap(1)
          .child(div().text_sm().font_medium().child(title))
          .child(div().text_xs().text_color(t.dim).child(section))));
  }

  previewRow(t, label, value) {
    return div().flex().items_center().justify_between().gap(12).text_sm()
      .child(div().text_color(t.dim).child(label))
      .child(div().max_w(180).truncate().font_medium().child(value));
  }

  progress(t, id, value, label, striped) {
    return Progress.new(id).value(value).flex().flex_col().gap(6)
      .child(div().flex().items_center().justify_between().text_xs()
        .child(div().text_color(t.muted).child(label))
        .child(div().text_color(t.dim).child(`${value}%`)))
      .child(ProgressTrack.new().h(7).rounded_full().bg(alpha(t.foreground, 0.08)).overflow_hidden()
        .child(ProgressIndicator.new().h_full().w(`${value}%`).rounded_full().bg(t.accent)
          .when(striped, (el) => el.loop("opacity", { from: 0.45, to: 1, period: 900 }))));
  }

  surfaceButton(t, title, subtitle, kind, demo) {
    return Button.new(`open-${demo}`).w_full().p(10).rounded(8).border(1).border_color(t.border)
      .bg(t.background).text_color(t.foreground).cursor_pointer().flex().items_center().justify_between()
      .hover((s) => s.bg(t.hover))
      .on_click(() => {
        const size = kind === "window" ? { width: 520, height: 330 } : kind === "popup" ? { width: 300, height: 190 } : { width: 480, height: 240 };
        openOverlay({ mod: MOD, props: { demo }, kind, ...size });
      })
      .child(div().flex().flex_col().gap(2).text_left()
        .child(div().text_sm().font_medium().child(title))
        .child(div().text_xs().text_color(t.dim).child(subtitle)))
      .child(div().text_color(t.dim).child("→"));
  }

  statCard(t, value, label, change, color, bars) {
    return div().flex_1().min_w(210).rounded(12).p(16).bg(t.surface ?? t.background).border(1).border_color(t.border).shadow_md()
      .child(div().flex().items_start().justify_between().gap(14)
        .child(div().flex().flex_col().gap(6)
          .child(div().text_xs().text_color(t.dim).child(label))
          .child(div().text_2xl().font_bold().child(value))
          .child(div().text_xs().text_color(color).child(change)))
        .child(div().pt(14).font_family("monospace").text_lg().text_color(color).child(bars)));
  }

  save(cx) {
    this.saved = true;
    notify({ title: "Project saved", body: this.form.name.value(), level: "success" });
    cx.notify();
  }
}
