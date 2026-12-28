/** @type {import('tailwindcss').Config} */
export default {
    content: [
        "./index.html",
        "./src/**/*.{js,ts,jsx,tsx}",
    ],
    theme: {
        extend: {
            colors: {
                crimson: {
                    DEFAULT: '#DC143C',
                    dark: '#a00f2e',
                    light: '#ff1f4b',
                },
                dark: {
                    bg: '#0a0a0a',
                    surface: '#111111',
                    card: '#1a1a1a',
                }
            },
            fontFamily: {
                orbitron: ['Orbitron', 'sans-serif'],
                rajdhani: ['Rajdhani', 'sans-serif'],
            },
            animation: {
                'pulse-glow': 'pulse-glow 2s ease-in-out infinite',
                'float': 'float 3s ease-in-out infinite',
            },
            keyframes: {
                'pulse-glow': {
                    '0%, 100%': {
                        boxShadow: '0 0 15px rgba(220, 20, 60, 0.4), 0 0 30px rgba(220, 20, 60, 0.3)'
                    },
                    '50%': {
                        boxShadow: '0 0 25px rgba(220, 20, 60, 0.6), 0 0 50px rgba(220, 20, 60, 0.5), 0 0 75px rgba(220, 20, 60, 0.3)'
                    },
                },
                'float': {
                    '0%, 100%': { transform: 'translateY(0px)' },
                    '50%': { transform: 'translateY(-10px)' },
                },
            },
        },
    },
    plugins: [],
}
