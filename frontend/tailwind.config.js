/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        // Master CardioSense Palette (Royal Medical Blue & Slate, Light/Dark CSS vars)
        canvas: 'var(--cs-canvas)',
        surface: 'var(--cs-surface)',
        navy: {
          DEFAULT: 'var(--cs-navy)',
          secondary: 'var(--cs-navy-sec)',
          muted: 'var(--cs-navy-muted)',
          dark: '#091222',
        },
        action: {
          DEFAULT: '#1542A1',
          hover: '#0F317B',
        },
        teal: {
          DEFAULT: '#1E60E2',
          light: 'var(--cs-teal-light)',
          50: '#F0F6FE',
          100: '#DBEAFE',
          200: '#BFDBFE',
          300: '#93C5FD',
          500: '#1E60E2',
          600: '#1A53C5',
          700: '#1542A1',
          800: '#0F317B',
        },
        border: {
          DEFAULT: 'var(--cs-border)',
          subtle: 'var(--cs-border)',
        },
        status: {
          success: 'var(--cs-success)',
          'success-bg': 'var(--cs-success-bg)',
          warning: 'var(--cs-warning)',
          'warning-bg': 'var(--cs-warning-bg)',
          critical: 'var(--cs-critical)',
          'critical-bg': 'var(--cs-critical-bg)',
          info: 'var(--cs-info)',
          'info-bg': 'var(--cs-info-bg)',
        },
        ecg: {
          waveform: '#1E60E2',
          grid: 'var(--cs-ecg-grid)',
          event: '#B42335',
          sample: '#8A5700',
        },
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'Roboto', 'sans-serif'],
        mono: ['JetBrains Mono', 'SFMono-Regular', 'Menlo', 'Monaco', 'Consolas', 'monospace'],
      },
      boxShadow: {
        'subtle': '0 1px 3px 0 rgba(15, 30, 54, 0.05), 0 1px 2px -1px rgba(15, 30, 54, 0.05)',
        'card': '0 1px 3px 0 rgba(15, 30, 54, 0.04), 0 4px 6px -2px rgba(15, 30, 54, 0.02)',
        'elevated': '0 10px 25px -5px rgba(15, 30, 54, 0.08), 0 8px 10px -6px rgba(15, 30, 54, 0.04)',
      }
    },
  },
  plugins: [],
}
