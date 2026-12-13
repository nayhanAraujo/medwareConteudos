import assert from 'node:assert/strict'
import test from 'node:test'
import { encodeFlex, readFlex, writeFlex } from '../utils/laudosFlex.ts'
import { flexConversionInventory } from '../utils/flexConversionInventory.ts'

test('the conversion inventory follows applied edits and preserves Flex evidence', () => {
  const original = encodeFlex([
    'TP:TX','VAR:VR_A','TIT:Base','TVVARIAVEL:T-REAL','FORMAT:4','NOPC:1','MV:000120004800100','F-TP:#',
    'TP:TX','VAR:VR_B','TIT:Resultado','TVVARIAVEL:T-REAL','FORMAT:4','F-TP:#',
    'TP:GU','TXT:Medidas','F-TP:#',
    'TP:FC','VAR:VR_B','TFUNCAO:#','%%?INI?%%','VALOR = VR_A','%%?FIM?%%','F-TP:#',
    'TP:OPC','TIT:Lista','TOPCAO:Normal','F-TP:#',
    'TP:VN','OBJORI:VR_A','OBJDES:VR_B','M/M/NOR:0;10;Normal','F-TP:#',
    'TP:IM','TMODELO:#','%%?INI?%%',String.raw`{\rtf1 <<VR_A>>\par <<VR_B>>}`,'%%?FIM?%%',''
  ].join('\r\n'))
  const changed = writeFlex(readFlex(original), new Map([[readFlex(original).functions[0].start,'VALOR = VR_A * 2']]))
  const inventory = flexConversionInventory(changed)
  assert.equal(inventory.fields[0].guide,2)
  assert.equal(inventory.fields[0].format,'0.00')
  assert.deepEqual([inventory.fields[0].x, inventory.fields[0].y], [12, 48])
  assert.equal(inventory.fields[3].functions[0],'VALOR = VR_A * 2')
  assert.equal(inventory.normals[0].destination,'VR_B')
  assert.equal(inventory.options[0].rows[0].mode,'default')
  assert.equal(inventory.print.text,'<<VR_A>>\n<<VR_B>>')
})
