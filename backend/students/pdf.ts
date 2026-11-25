import PDFDocument from "pdfkit";

export function createPdf(
  title: string,
  headers: string[],
  rows: Array<Array<string | number | null>>,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const document = new PDFDocument({ size: "A4", layout: "landscape", margin: 36 });
    const chunks: Buffer[] = [];
    document.on("data", (chunk: Buffer) => chunks.push(chunk));
    document.on("end", () => resolve(Buffer.concat(chunks)));
    document.on("error", reject);

    const margin = 36;
    const columnWidth = (document.page.width - margin * 2) / headers.length;

    function drawRow(cells: Array<string | number | null>, y: number, bold: boolean) {
      document.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(8);
      cells.forEach((cell, index) => {
        document.text(
          cell === null || cell === undefined ? "" : String(cell),
          margin + index * columnWidth + 3,
          y,
          { width: columnWidth - 6, height: 18, ellipsis: true },
        );
      });
    }

    document.fontSize(16).font("Helvetica-Bold").text(title, margin, margin);
    let y = margin + 32;
    drawRow(headers, y, true);
    y += 20;

    for (const row of rows) {
      if (y > document.page.height - margin - 24) {
        document.addPage();
        y = margin;
        drawRow(headers, y, true);
        y += 20;
      }
      drawRow(row, y, false);
      y += 18;
    }

    document.end();
  });
}
