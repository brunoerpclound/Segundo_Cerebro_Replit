const categories = [
  [
    "Imagem",
    "png jpg jpeg webp gif svg heic avif tiff bmp",
    "#D76200",
    "#FFAD55",
    "image",
  ],
  ["PDF", "pdf", "#E51B23", "#FF7777", "PDF"],
  ["Texto", "txt", "#000000", "#F5F5F5", "text"],
  ["Markdown", "md mdx markdown", "#7020D6", "#CBA3FF", "markdown"],
  ["Dados tabulares", "csv tsv", "#008338", "#60DF94", "CSV"],
  ["Documento", "doc docx odt rtf", "#225CC7", "#86B5FF", "DOC"],
  ["Planilha", "xls xlsx ods", "#007566", "#56DCC3", "table"],
  ["Apresentação", "ppt pptx odp", "#BE4728", "#FF9578", "PPT"],
  ["Áudio", "mp3 wav ogg m4a flac", "#A92277", "#FF93D1", "♪"],
  ["Vídeo", "mp4 mov avi mkv webm", "#5144B9", "#AEA5FF", "video"],
  ["Compactado", "zip rar 7z tar gz", "#956007", "#F5C457", "ZIP"],
  ["Dados", "json yaml yml xml", "#B45309", "#FFB868", "{ }"],
  ["Código", "js ts html css py sql", "#036D94", "#70D7FF", "&lt;/&gt;"],
  ["Outros", "", "#566174", "#B6C3D6", "?"],
];
const byExtension = new Map(
  categories.flatMap((item) => item[1].split(" ").map((ext) => [ext, item])),
);
function category(name) {
  const leaf = name.split("/").at(-1);
  return (
    byExtension.get(/\.(\w+)$/.exec(leaf)?.[1].toLowerCase()) ||
    categories.at(-1)
  );
}
export const fileKinds = categories.map(([name]) => name);
export const folderFileIcon = (type) =>
  fileIcon(
    "file." +
      (categories.find(([name]) => name === type)?.[1].split(" ")[0] || ""),
  );
export const fileKind = (name) => category(name)[0];
export function fileIcon(name) {
  const [label, , light, dark, mark] = category(name);
  const custom = {
    image:
      '<rect x="2" y="4" width="20" height="16" rx="3"/><circle cx="8" cy="9" r="1.5"/><path d="m2 17 6-5 4 4 4-5 6 6"/>',
    markdown:
      '<rect x="1" y="5" width="22" height="14" rx="2"/><path d="M4 15V9l4 4 4-4v6m5-6v6m-2-2 2 2 2-2"/>',
    text: '<path d="M7 12h10M7 15h10M7 18h7"/>',
    table: '<path d="M7 12h10v7H7zM12 12v7M7 15.5h10"/>',
    video: '<path d="m9 12 6 4-6 4z" fill="currentColor" stroke="none"/>',
  };
  const outline =
    mark === "image" || mark === "markdown"
      ? ""
      : '<path d="M4 2h10l6 6v14H4zM14 2v6h6"/>';
  const detail =
    custom[mark] ||
    '<text x="12" y="17.4" text-anchor="middle" fill="currentColor" stroke="none" font-size="6.2" font-weight="750">' +
      mark +
      "</text>";
  return (
    '<svg class="file-format-icon" role="img" aria-label="' +
    label +
    '" style="--format-light:' +
    light +
    ";--format-dark:" +
    dark +
    '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round">' +
    outline +
    detail +
    "</svg>"
  );
}
export const assetUrl = (id, download = false) =>
  "/api/inbox/asset/" +
  encodeURIComponent(id) +
  (download ? "?download=1" : "");
export function filePreview(item, url, escape) {
  if (/^(png|jpe?g)$/i.test(item.extension))
    return (
      '<img class="inbox-preview-image" alt="' +
      escape(item.name) +
      '" src="' +
      escape(url) +
      '">'
    );
  if (item.extension === "pdf")
    return (
      '<iframe class="inbox-preview-pdf" title="Prévia do PDF" src="' +
      escape(url) +
      '"></iframe>'
    );
  return (
    '<pre class="inbox-preview-text">' + escape(item.text || "") + "</pre>"
  );
}
