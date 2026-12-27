/** @type {import('tailwindcss').Config} */
const v = (name) => `rgb(var(--c-${name}) / <alpha-value>)`;

export default {
  darkMode: ["class"],
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        // All colours come from CSS variables (src/styles/tokens.css), so every
        // class below re-themes automatically for dark / light.
        bg: v("bg"),
        sidebar: v("sidebar"),
        card: v("card"),
        elevated: v("elevated"),
        hover: v("hover"),
        line: { DEFAULT: v("border"), strong: v("border-strong") },
        overlay: v("overlay"),
        // Brand + status. DEFAULT = fills/rings/charts, `text` = readable as text,
        // `solid` = background of a filled button with a white label.
        primary: { DEFAULT: v("primary"), text: v("primary-text"), solid: v("primary-solid"), "solid-hover": v("primary-solid-hover") },
        secondary: { DEFAULT: v("secondary"), text: v("secondary-text") },
        danger: { DEFAULT: v("danger"), text: v("danger-text"), solid: v("danger-solid"), "solid-hover": v("danger-solid-hover") },
        warning: { DEFAULT: v("warning"), text: v("warning-text") },
        success: { DEFAULT: v("success"), text: v("success-text") },
        info: { DEFAULT: v("info"), text: v("info-text") },
        "on-solid": v("on-solid"),
        fg: { DEFAULT: v("text"), 2: v("text-2") },
        muted: v("muted"),

        // ---- Legacy names used by the existing pages: kept, now theme-aware ----
        ink: { 950: v("bg"), 900: v("bg"), 800: v("card"), 700: v("elevated"), 600: v("hover"), border: v("border") },
        signal: {
          blue: v("primary"), "blue-bright": v("primary-text"),
          red: v("danger"), "red-bright": v("danger-text"),
          amber: v("warning"), green: v("success"),
        },
        text: { primary: v("text"), secondary: v("text-2"), muted: v("muted") },
      },
      fontFamily: {
        sans: ["Inter Variable", "Inter", "ui-sans-serif", "system-ui", "-apple-system", "Segoe UI", "sans-serif"],
      },
      fontSize: {
        xs: ["12px", { lineHeight: "16px" }],
        sm: ["13px", { lineHeight: "20px" }],
        base: ["14px", { lineHeight: "22px" }],
        md: ["16px", { lineHeight: "24px" }],
        lg: ["20px", { lineHeight: "28px" }],
        xl: ["26px", { lineHeight: "32px" }],
        "2xl": ["34px", { lineHeight: "40px" }],
        "3xl": ["48px", { lineHeight: "52px" }],
      },
      spacing: {
        18: "72px",
        22: "88px",
      },
      borderRadius: {
        xs: "4px",
        sm: "8px",
        md: "12px",
        lg: "16px",
        xl: "20px",
      },
      boxShadow: {
        // Used sparingly: popovers, modals, toasts — never on static cards
        subtle: "var(--shadow-sm)",
        elevate: "var(--shadow-elevate)",
        "elevate-lg": "var(--shadow-lg)",
        ring: "0 0 0 1px rgb(var(--c-primary) / 0.5)",
      },
      keyframes: {
        "fade-in": { from: { opacity: 0 }, to: { opacity: 1 } },
        "slide-up": { from: { opacity: 0, transform: "translateY(6px)" }, to: { opacity: 1, transform: "translateY(0)" } },
        "pulse-live": {
          "0%, 100%": { opacity: 1 },
          "50%": { opacity: 0.45 },
        },
      },
      animation: {
        "fade-in": "fade-in 180ms ease-out",
        "slide-up": "slide-up 220ms ease-out",
        "pulse-live": "pulse-live 1.6s ease-in-out infinite",
      },
    },
  },
  plugins: [],
};
