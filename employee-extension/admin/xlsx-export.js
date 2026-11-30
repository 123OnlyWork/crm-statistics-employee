const sheetNS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const relNS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const packageNS = 'http://schemas.openxmlformats.org/package/2006/relationships';

function xml(value) {
  return String(value).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
    .replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[char]));
}

async function makeXlsx(sheets) {
  const zip = new JSZip();
  const workbookType = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
  const add = (path, body) => zip.file(path, '<?xml version="1.0" encoding="UTF-8"?>' + body);
  const sheetPaths = sheets.map((_, index) => 'worksheets/sheet' + (index + 1) + '.xml');
  add('[Content_Types].xml', `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
    <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
    <Default Extension="xml" ContentType="application/xml"/>
    <Override PartName="/xl/styles.xml" ContentType="${workbookType}.styles+xml"/>
    <Override PartName="/xl/workbook.xml" ContentType="${workbookType}.sheet.main+xml"/>
    ${sheetPaths.map(path => `<Override PartName="/xl/${path}" ContentType="${workbookType}.worksheet+xml"/>`).join('')}
  </Types>`);
  add('_rels/.rels', `<Relationships xmlns="${packageNS}">
    <Relationship Id="rId1" Type="${relNS}/officeDocument" Target="xl/workbook.xml"/>
  </Relationships>`);
  add('xl/_rels/workbook.xml.rels', `<Relationships xmlns="${packageNS}">
    <Relationship Id="rIdStyles" Type="${relNS}/styles" Target="styles.xml"/>
    ${sheetPaths.map((path, index) => `<Relationship Id="rId${index+1}" Type="${relNS}/worksheet" Target="${path}"/>`).join('')}
  </Relationships>`);
  add('xl/workbook.xml', `<workbook xmlns="${sheetNS}" xmlns:r="${relNS}"><sheets>
    ${sheets.map(([name], index) => `<sheet name="${xml(name)}" sheetId="${index+1}" r:id="rId${index+1}"/>`).join('')}
  </sheets></workbook>`);
  const timeFormat = '[>=0.0416666666666666][h]" ч "mm" мин "ss" с";' +
    '[>=0.000694444444444444][m]" мин "ss" с";[s].000" с"';
  add('xl/styles.xml', `<styleSheet xmlns="${sheetNS}">
    <numFmts count="1"><numFmt numFmtId="164" formatCode="${xml(timeFormat)}"/></numFmts>
    <fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>
    <fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
    <borders count="1"><border/></borders>
    <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
    <cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
      <xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs>
    <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
  </styleSheet>`);
  sheets.forEach(([, rows, durationColumns = []], index) => {
    const column = index => String.fromCharCode(65 + index);
    const body = rows.map((row, y) => `<row r="${y+1}">${row.map((value,x) => {
      const ref = column(x) + (y+1);
      if (value == null) return '';
      if (Number.isFinite(value) && y > 0 && durationColumns.includes(x)) {
        return `<c r="${ref}" s="1"><v>${value / 86400000}</v></c>`;
      }
      if (Number.isFinite(value)) return `<c r="${ref}"><v>${value}</v></c>`;
      return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xml(value)}</t></is></c>`;
    }).join('')}</row>`).join('');
    const lastCell = column(rows[0].length - 1) + rows.length;
    add('xl/' + sheetPaths[index], `<worksheet xmlns="${sheetNS}">
      <dimension ref="A1:${lastCell}"/>
      <sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
      <cols><col min="1" max="${rows[0].length}" width="24" customWidth="1"/></cols>
      <sheetData>${body}</sheetData><autoFilter ref="A1:${lastCell}"/>
    </worksheet>`);
  });
  return zip.generateAsync({type:'uint8array', compression:'DEFLATE'});
}

async function downloadXlsx(name, sheets, signal) {
  const bytes = await makeXlsx(sheets);
  signal.throwIfAborted();
  const url = URL.createObjectURL(new Blob([bytes], {
    type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
