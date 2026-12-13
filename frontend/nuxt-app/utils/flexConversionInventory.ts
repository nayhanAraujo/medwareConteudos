import { decodeFlex, readFlex } from './laudosFlex.ts'
import { readFlexFieldProperties } from './laudosFlexFieldProperties.ts'
import { readFlexRecords } from './laudosFlexRecords.ts'
import { readFlexVisual } from './laudosFlexVisual.ts'
import { flexPreviewSourceMap } from './laudosFlexPreview.ts'
import { isFlexRtf } from './laudosFlexPrint.ts'

export function flexConversionInventory(bytes: Uint8Array) {
  const properties = readFlexFieldProperties(bytes)
  const records = readFlexRecords(bytes)
  const guides = readFlexVisual(bytes)
  const functions = readFlex(bytes, { allowEmpty: true }).functions
  const text = decodeFlex(bytes)
  const rtf = records.print !== null && isFlexRtf(records.print)
  const preview = records.print === null ? null : flexPreviewSourceMap(records.print, true)
  return {
    guides: guides.map(({ id, title }) => ({ id, title })),
    fields: properties.fields.map(field => {
      const record = properties.records[field.id]!
      const visual = guides.flatMap(guide => guide.objects.filter(object => object.id === field.id)
        .map(object => ({ guide: guide.id, click: object.clickScript, x: object.x, y: object.y })))
      return {
        ...field,
        guide: visual[0]?.guide,
        x: visual[0]?.x ?? 0,
        y: visual[0]?.y ?? 0,
        unit: properties.units[Number(field.values.UNIMED)],
        format: properties.formats[Number(field.values.FORMAT)],
        entries: record.fields.map(entry => ({ key: entry.key, value: entry.frame ? text.slice(entry.frame.start, entry.frame.end) : entry.value })),
        functions: functions.filter(fn => fn.recordId === field.id).map(fn => fn.body),
        click: visual[0]?.click
      }
    }),
    normals: records.normals,
    options: records.options,
    print: records.print === null ? null : {
      rtf,
      text: preview!.paragraphs.map(paragraph => paragraph.runs.map(run => run.text).join('')).join('\n'),
      original: records.print,
      readable: !rtf || preview!.rootEnd >= 0
    }
  }
}
