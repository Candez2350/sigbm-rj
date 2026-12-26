import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        erj: {
          navy: '#0f386b',
          blue: '#1a569e',
          sky: '#e8f0fa',
          gold: '#c89d2c',
        },
      },
    },
  },
  plugins: [],
};

export default config;
