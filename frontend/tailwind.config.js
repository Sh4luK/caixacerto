import colors from "tailwindcss/colors";

/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        // Verde floresta: superfícies escuras, ações e estado ativo
        brand: {
          50: "#eef4ef", 100: "#d6e6d9", 200: "#aecdb4", 300: "#7fae89", 400: "#4f8b5e",
          500: "#2f6e42", 600: "#235a35", 700: "#1a4a2c", 800: "#123622", 900: "#0c2619", 950: "#06140c",
        },
        // Fundo da página (papel quente) e tinta (texto/botões pretos)
        canvas: "#ebeae6",
        ink: { DEFAULT: "#0d110e", soft: "#3a403b" },
        // Neutros quentes no lugar do slate frio, para todo o app herdar o tom
        slate: colors.stone,
      },
      fontFamily: {
        sans: ["Outfit Variable", "Outfit", "system-ui", "-apple-system", "Segoe UI", "Roboto", "sans-serif"],
        display: ["Outfit Variable", "Outfit", "system-ui", "sans-serif"],
      },
      borderRadius: { "4xl": "2rem" },
      backgroundImage: {
        leaves: "url('/leaves.svg')",
      },
    },
  },
  plugins: [],
};
