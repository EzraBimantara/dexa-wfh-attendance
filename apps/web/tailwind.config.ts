import type { Config } from "tailwindcss"

// Tailwind 3.4 • path relatif dari apps/web
export default {
  "content": [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}"
  ],
  "theme": {
    "extend": {
      "colors": {
        "brand": "var(--brand)",
        "brand-hover": "var(--brand-hover)",
        "brand-dark": "var(--brand-dark)",
        "brand-pressed": "var(--brand-pressed)",
        "brand-tint": "var(--brand-tint)",
        "sienna": "var(--sienna)",
        "sienna-tint": "var(--sienna-tint)",
        "sienna-subtle": "var(--sienna-subtle)",
        "sienna-dark": "var(--sienna-dark)",
        "surface": "var(--surface)",
        "on-brand": "var(--on-brand)",
        "surface-subtle": "var(--surface-subtle)",
        "surface-hover": "var(--surface-hover)",
        "border": "var(--border)",
        "border-subtle": "var(--border-subtle)",
        "input": "var(--input)",
        "secondary": "var(--secondary)",
        "muted": "var(--muted)",
        "disabled": "var(--disabled)",
        "link": "var(--link)",
        "focus": "var(--focus)",
        "focus-inverse": "var(--focus-inverse)",
        "focus-offset": "var(--focus-offset)",
        "focus-input": "var(--focus-input)",
        "icon": "var(--icon)",
        "icon-active": "var(--icon-active)",
        "link-hover": "var(--link-hover)",
        "progress": "var(--progress)",
        "track": "var(--track)",
        "grid": "var(--grid)",
        "danger": "var(--danger)",
        "danger-bg": "var(--danger-bg)",
        "danger-border": "var(--danger-border)",
        "danger-hover": "var(--danger-hover)",
        "danger-pressed": "var(--danger-pressed)",
        "error": "var(--error)",
        "overlay": "var(--overlay)",
        "slate-50": "var(--slate-50)",
        "slate-100": "var(--slate-100)",
        "slate-200": "var(--slate-200)",
        "slate-300": "var(--slate-300)",
        "slate-400": "var(--slate-400)",
        "slate-500": "var(--slate-500)",
        "slate-600": "var(--slate-600)",
        "slate-700": "var(--slate-700)",
        "slate-800": "var(--slate-800)",
        "slate-900": "var(--slate-900)",
        "ink": "var(--ink)",
        "clock": "var(--clock)",
        "brand-border": "var(--brand-border)",
        "libur-dot": "var(--libur-dot)",
        "canvas": "var(--page)",
        "primary": "var(--text)",
        "banner": "var(--profile-banner-bg)",
        "hadir": {
          "DEFAULT": "var(--hadir-bg)",
          "fg": "var(--hadir-fg)",
          "dot": "var(--hadir-dot)"
        },
        "terlambat": {
          "DEFAULT": "var(--terlambat-bg)",
          "fg": "var(--terlambat-fg)",
          "dot": "var(--terlambat-dot)"
        },
        "belum": {
          "DEFAULT": "var(--belum-bg)",
          "fg": "var(--belum-fg)",
          "dot": "var(--belum-dot)"
        },
        "tanpa-catatan": {
          "DEFAULT": "var(--tanpa-catatan-bg)",
          "fg": "var(--tanpa-catatan-fg)",
          "dot": "var(--tanpa-catatan-dot)"
        },
        "izin": {
          "DEFAULT": "var(--izin-bg)",
          "fg": "var(--izin-fg)",
          "dot": "var(--izin-dot)"
        },
        "cuti": {
          "DEFAULT": "var(--cuti-bg)",
          "fg": "var(--cuti-fg)",
          "dot": "var(--cuti-dot)"
        },
        "alpha": {
          "DEFAULT": "var(--alpha-bg)",
          "fg": "var(--alpha-fg)",
          "dot": "var(--alpha-dot)"
        },
        "aktif": {
          "DEFAULT": "var(--aktif-bg)",
          "fg": "var(--aktif-fg)",
          "dot": "var(--aktif-dot)"
        },
        "nonaktif": {
          "DEFAULT": "var(--nonaktif-bg)",
          "fg": "var(--nonaktif-fg)",
          "dot": "var(--nonaktif-dot)"
        },
        "absent": {
          "DEFAULT": "var(--absent-bg)",
          "fg": "var(--absent-fg)",
          "dot": "var(--absent-dot)"
        },
        "div": {
          "it": {
            "DEFAULT": "var(--div-it-bg)",
            "fg": "var(--div-it-fg)"
          },
          "hr": {
            "DEFAULT": "var(--div-hr-bg)",
            "fg": "var(--div-hr-fg)"
          },
          "finance": {
            "DEFAULT": "var(--div-finance-bg)",
            "fg": "var(--div-finance-fg)"
          },
          "marketing": {
            "DEFAULT": "var(--div-marketing-bg)",
            "fg": "var(--div-marketing-fg)"
          },
          "operations": {
            "DEFAULT": "var(--div-operations-bg)",
            "fg": "var(--div-operations-fg)"
          },
          "sales": {
            "DEFAULT": "var(--div-sales-bg)",
            "fg": "var(--div-sales-fg)"
          },
          "procurement": {
            "DEFAULT": "var(--div-procurement-bg)",
            "fg": "var(--div-procurement-fg)"
          },
          "qa": {
            "DEFAULT": "var(--div-qa-bg)",
            "fg": "var(--div-qa-fg)"
          },
          "rnd": {
            "DEFAULT": "var(--div-rnd-bg)",
            "fg": "var(--div-rnd-fg)"
          },
          "other": {
            "DEFAULT": "var(--div-other-bg)",
            "fg": "var(--div-other-fg)"
          }
        },
        "chart": {
          "present": "var(--chart-present)",
          "late": "var(--chart-late)",
          "normal": "var(--chart-arrival-normal)",
          "today": "var(--chart-arrival-today)",
          "stripe": "var(--chart-stripe)",
          "reference": "var(--chart-reference)",
          "arrival-late": "var(--chart-arrival-late)"
        }
      },
      "fontFamily": {
        "sans": [
          "var(--font-sans)"
        ]
      },
      "fontSize": {
        "caption": [
          "var(--font-caption)",
          {
            "lineHeight": "var(--leading-caption)",
            "fontWeight": "var(--weight-caption)"
          }
        ],
        "small": [
          "var(--font-small)",
          {
            "lineHeight": "var(--leading-small)",
            "fontWeight": "var(--weight-small)"
          }
        ],
        "body": [
          "var(--font-body)",
          {
            "lineHeight": "var(--leading-body)",
            "fontWeight": "var(--weight-body)"
          }
        ],
        "card": [
          "var(--font-card)",
          {
            "lineHeight": "var(--leading-card)",
            "fontWeight": "var(--weight-card)"
          }
        ],
        "section": [
          "var(--font-section)",
          {
            "lineHeight": "var(--leading-section)",
            "fontWeight": "var(--weight-section)"
          }
        ],
        "title": [
          "var(--font-page)",
          {
            "lineHeight": "var(--leading-page)",
            "fontWeight": "var(--weight-page)"
          }
        ],
        "stat": [
          "var(--font-stat)",
          {
            "lineHeight": "var(--leading-stat)",
            "fontWeight": "var(--weight-stat)"
          }
        ],
        "time": [
          "var(--font-clock)",
          {
            "lineHeight": "var(--leading-clock)",
            "fontWeight": "var(--weight-clock)"
          }
        ]
      },
      "spacing": {
        "page-y": "var(--space-page-y)",
        "page-x": "var(--space-page-x)",
        "cards": "var(--space-cards)",
        "card": "var(--space-card)",
        "clock": "var(--space-clock)",
        "calendar": "var(--space-calendar)",
        "stat": "var(--space-stat)",
        "section": "var(--space-section)",
        "heading": "var(--space-heading)",
        "control": "var(--space-control)",
        "login": "var(--space-login)"
      },
      "maxWidth": {
        "login": "var(--login-max)"
      },
      "borderRadius": {
        "sm": "var(--radius-sm)",
        "button": "var(--radius-button)",
        "input": "var(--radius-input)",
        "tile": "var(--radius-tile)",
        "stat": "var(--radius-stat)",
        "card": "var(--radius-card)",
        "modal": "var(--radius-modal)",
        "pill": "var(--radius-pill)",
        "login": "var(--radius-login)"
      },
      "boxShadow": {
        "card": "var(--shadow-card)",
        "clock": "var(--shadow-clock)",
        "login": "var(--shadow-login)",
        "popover": "var(--shadow-popover)",
        "modal": "var(--shadow-modal)"
      },
      "transitionDuration": {
        "fast": "var(--duration-fast)",
        "base": "var(--duration-base)",
        "card": "var(--duration-card)",
        "peek": "var(--duration-peek)",
        "slow": "var(--duration-slow)"
      },
      "transitionTimingFunction": {
        "out": "var(--ease-out)"
      },
      "backgroundImage": {
        "today-stripes": "repeating-linear-gradient(135deg, transparent 0 5px, var(--chart-stripe) 5px 7px)"
      }
    }
  },
  "plugins": []
} satisfies Config
