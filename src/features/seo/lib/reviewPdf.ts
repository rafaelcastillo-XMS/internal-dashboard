/**
 * Page end offsets for slicing a tall render into pages without cutting a line in half.
 * Each page ends at the lowest blank row (the gap between lines) in its bottom quarter;
 * with no gap there, the page is cut at full height.
 */
export function pageBreaks(total: number, page: number, isBlank: (y: number) => boolean): number[] {
  const ends: number[] = []
  let start = 0
  while (total - start > page) {
    let end = Math.floor(start + page)
    const floor = start + page * 0.75
    while (end > floor && !isBlank(end)) end--
    if (end <= floor) end = Math.floor(start + page)
    ends.push(end)
    start = end
  }
  ends.push(total)
  return ends
}

export async function downloadElementAsPdf(element: HTMLElement, filename: string) {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import('html2canvas'), import('jspdf')])
  const canvas = await html2canvas(element, {
    scale: 2, backgroundColor: '#ffffff', useCORS: true, logging: false,
    onclone: doc => {
      // Light theme in the copy: dark-mode text would be unreadable on the white PDF page.
      doc.documentElement.classList.remove('dark')
      // html2canvas garbles inline boxes with background/padding when they wrap onto a new line.
      doc.head.insertAdjacentHTML('beforeend', '<style>code{background:none!important;padding:0!important}</style>')
    },
  })
  const pixels = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data
  // A row is a gap between lines when almost every pixel is near-white (table and card borders still cross it).
  function isBlank(y: number) {
    let ink = 0
    for (let i = y * canvas.width * 4; i < (y + 1) * canvas.width * 4; i += 4) {
      if (pixels[i] + pixels[i + 1] + pixels[i + 2] < 700 && ++ink > canvas.width * 0.01) return false
    }
    return true
  }

  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' })
  const margin = 12
  const width = pdf.internal.pageSize.getWidth() - margin * 2
  const pxPerMm = canvas.width / width
  const pagePx = (pdf.internal.pageSize.getHeight() - margin * 2) * pxPerMm
  let start = 0
  for (const end of pageBreaks(canvas.height, pagePx, isBlank)) {
    const slice = document.createElement('canvas')
    slice.width = canvas.width
    slice.height = Math.max(1, end - start)
    const context = slice.getContext('2d')!
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, slice.width, slice.height)
    context.drawImage(canvas, 0, start, canvas.width, slice.height, 0, 0, slice.width, slice.height)
    if (start > 0) pdf.addPage()
    pdf.addImage(slice.toDataURL('image/jpeg', 0.92), 'JPEG', margin, margin, width, slice.height / pxPerMm)
    start = end
  }
  pdf.save(filename)
}
