// Appbuilder: the Mermaid import of Excalidraw is not part of the product. Its menu entry is not shown; this module
// exists so the import inside Excalidraw resolves without Mermaid.
export async function parseMermaidToExcalidraw() {
  throw new Error('Mermaid import is not available in this product.')
}
export default { parseMermaidToExcalidraw }
