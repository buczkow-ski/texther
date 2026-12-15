// Vite compile-time flags and asset query types
declare const __TEXTHER_DEMO__: boolean;

declare module '*?raw' {
  const content: string;
  export default content;
}
