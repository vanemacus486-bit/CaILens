import { exportTextFile, isTauri } from '@/data/tauriFs'

function browserDownload(content: string, filename: string, mime: string): void {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

export async function saveTextFile(content: string, filename: string, mime: string): Promise<void> {
  // The backend selects the destination and writes once; JS receives no path grant.
  if (isTauri()) {
    await exportTextFile(content, filename)
    return
  }


  // Browser
  browserDownload(content, filename, mime)
}
