/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        sj: {
          // Brand colors are driven by CSS variables so workspace admins can
          // change them from Admin → Workspace. Defaults match SyberJet crimson.
          crimson:    'rgb(var(--sj-brand-rgb, 227 31 38) / <alpha-value>)',
          crimson_d:  'rgb(var(--sj-brand-rgb-d, 168 22 27) / <alpha-value>)',
          crimson_l:  'rgb(var(--sj-brand-rgb-l, 255 90 96) / <alpha-value>)',
          // Surfaces — slightly warmer, more separation between layers
          ink:        '#0c0c0e',
          panel:      '#15151a',
          panel2:     '#1c1c22',
          panel3:     '#26262d',
          border:     '#2b2b33',
          border_l:   '#3a3a44',
          // Text — bumped contrast
          text:       '#ecedf0',
          muted:      '#a0a0a8',
          dim:        '#6a6a74',
          // Semantic
          success:    '#34d399',
          warn:       '#fbbf24',
          danger:     '#f87171'
        },
        classification: {
          PUBLIC:       '#5a5a5a',
          INTERNAL:     '#7a7a7a',
          CONFIDENTIAL: '#b8860b',
          CUI:          '#c2410c',
          EAR:          '#a21caf',
          ITAR:         '#dc2626',
          SECRET:       '#7f1d1d'
        }
      },
      fontFamily: {
        sans: ['"Inter Tight"', 'system-ui', 'sans-serif'],
        display: ['"Space Grotesk"', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'monospace']
      },
      fontSize: {
        // Tight, deliberate scale — base bumped from 14 to 14.5
        '2xs': ['11px',  { lineHeight: '1.4' }],
        xs:   ['12px',  { lineHeight: '1.5' }],
        sm:   ['13px',  { lineHeight: '1.55' }],
        base: ['14.5px', { lineHeight: '1.55' }],
        md:   ['15px',  { lineHeight: '1.55' }],
        lg:   ['17px',  { lineHeight: '1.4' }],
        xl:   ['20px',  { lineHeight: '1.3' }],
        '2xl':['24px',  { lineHeight: '1.25' }],
        '3xl':['30px',  { lineHeight: '1.2' }]
      },
      boxShadow: {
        panel: '0 1px 0 0 rgba(255,255,255,0.02) inset, 0 8px 24px -12px rgba(0,0,0,0.6)',
        pop:   '0 12px 32px -10px rgba(0,0,0,0.7), 0 2px 6px rgba(0,0,0,0.4)'
      },
      keyframes: {
        slideIn:  { '0%': { opacity: 0, transform: 'translateY(4px)' }, '100%': { opacity: 1, transform: 'translateY(0)' } },
        fadeIn:   { '0%': { opacity: 0 }, '100%': { opacity: 1 } },
        pulseDot: { '0%,100%': { opacity: 0.4 }, '50%': { opacity: 1 } }
      },
      animation: {
        slideIn:  'slideIn 120ms ease-out',
        fadeIn:   'fadeIn 120ms ease-out',
        pulseDot: 'pulseDot 1.6s ease-in-out infinite'
      }
    }
  },
  plugins: []
};
