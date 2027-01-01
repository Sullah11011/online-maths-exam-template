/**
 * Grade 3 Mathematics exam: Google Sheet and Google Form receiver.
 * Paste this into Extensions > Apps Script of your results spreadsheet.
 * Full steps: docs/GOOGLE-SETUP.md
 *
 * The secret key is kept in Script Properties, never in this code.
 */
var RESULTS = 'Results';
var SUMMARY = 'Summary';
var HEADERS = ['Submitted On', 'Student Name', 'Roll Number', 'Class', 'Section', 'School', 'Start Time',
  'Submission Time', 'Time Taken', 'Total Marks', 'Obtained Marks', 'Percentage', 'Examination Status',
  'Attempt Status', 'Receipt', 'Attempt ID'];
var FORM_FIELDS = ['Student Name', 'Roll Number', 'Class', 'Section', 'Examination Start Time',
  'Examination Submission Time', 'Total Time Taken', 'Total Marks', 'Obtained Marks', 'Percentage',
  'Examination Status', 'Attempt Status'];

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Maths Exam')
    .addItem('1. Set up this sheet', 'setupSheet')
    .addItem('2. Save the secret key', 'askKey')
    .addItem('3. Connect a Google Form (optional)', 'askForm')
    .addToUi();
}

function setupSheet() {
  var ss = SpreadsheetApp.getActive();
  PropertiesService.getScriptProperties().setProperty('SHEET_ID', ss.getId());
  var sh = ss.getSheetByName(RESULTS) || ss.insertSheet(RESULTS, 0);
  sh.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS])
    .setFontWeight('bold').setBackground('#1d3c8f').setFontColor('#ffffff').setWrap(true);
  sh.setFrozenRows(1);
  sh.setFrozenColumns(3);
  sh.getRange('A2:A').setNumberFormat('dd mmm yyyy');
  sh.getRange('B2:F').setNumberFormat('@');
  sh.getRange('G2:H').setNumberFormat('dd mmm yyyy, hh:mm:ss');
  sh.getRange('L2:L').setNumberFormat('0.00"%"');
  sh.setColumnWidth(2, 190);
  sh.setColumnWidth(6, 170);
  sh.setColumnWidths(7, 2, 165);
  sh.setColumnWidth(13, 190);

  var sm = ss.getSheetByName(SUMMARY) || ss.insertSheet(SUMMARY, 1);
  sm.clear();
  var live = RESULTS + '!N2:N,"Locked"';
  sm.getRange(1, 1, 6, 2).setValues([
    ['Results summary', ''],
    ['Papers received', '=COUNTIFS(' + live + ')'],
    ['Average percentage', '=IFERROR(ROUND(AVERAGEIFS(' + RESULTS + '!L2:L,' + live + '),2),"")'],
    ['Highest marks', '=IF(B2=0,"",MAXIFS(' + RESULTS + '!K2:K,' + live + '))'],
    ['Lowest marks', '=IF(B2=0,"",MINIFS(' + RESULTS + '!K2:K,' + live + '))'],
    ['Auto-submitted', '=COUNTIFS(' + live + ',' + RESULTS + '!M2:M,"Auto*")']
  ]);
  sm.getRange('A1').setFontSize(14).setFontWeight('bold');
  sm.setColumnWidth(1, 200);
  toast_('The sheet is ready.');
}

function askKey() {
  var ui = SpreadsheetApp.getUi();
  var r = ui.prompt('Secret key', 'Paste the key from the exam dashboard (Settings, Google Sheet):', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  var key = r.getResponseText().trim();
  if (!/^[0-9a-f]{48}$/.test(key)) { ui.alert('That does not look like the key. Copy it again from the dashboard.'); return; }
  PropertiesService.getScriptProperties().setProperty('EXAM_KEY', key);
  toast_('The key is saved.');
}

/** Connects your form, or makes a new one when you leave the box empty. */
function askForm() {
  var ui = SpreadsheetApp.getUi();
  var r = ui.prompt('Google Form', 'Paste the EDIT link of your form (it ends with /edit). Leave empty to make a new form:', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  var link = r.getResponseText().trim(), form;
  try {
    form = link ? FormApp.openByUrl(link) : FormApp.create('Grade 3 Mathematics exam records');
  } catch (e) { ui.alert('That form could not be opened. Paste the edit link of a form you own.'); return; }
  var have = {};
  form.getItems().forEach(function (i) { have[i.getTitle().trim()] = true; });
  FORM_FIELDS.forEach(function (t) { if (!have[t]) form.addTextItem().setTitle(t); });
  if (!link) form.setDestination(FormApp.DestinationType.SPREADSHEET, SpreadsheetApp.getActive().getId());
  PropertiesService.getScriptProperties().setProperty('FORM_ID', form.getId());
  ui.alert('The form is connected. Each new result will also be sent to it.');
}

function toast_(m) { SpreadsheetApp.getActive().toast(m, 'Maths Exam'); }

function doGet() { return out_({ ok: true, message: 'The exam sheet receiver is running.' }); }

function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    var props = PropertiesService.getScriptProperties();
    var body = JSON.parse(e.postData.contents);
    var key = props.getProperty('EXAM_KEY');
    if (!key) return out_({ ok: false, error: 'The secret key is not saved in the sheet yet.' });
    if (body.key !== key) return out_({ ok: false, error: 'The secret key in the sheet does not match the dashboard.' });
    lock.waitLock(20000);
    return out_(record_(props, body.record));
  } catch (err) {
    return out_({ ok: false, error: 'Sheet error: ' + String(err && err.message || err).slice(0, 150) });
  } finally {
    lock.releaseLock();
  }
}

function record_(props, r) {
  var id = props.getProperty('SHEET_ID');
  var sh = id && SpreadsheetApp.openById(id).getSheetByName(RESULTS);
  if (!sh) return { ok: false, error: 'Run "Set up this sheet" from the Maths Exam menu first.' };
  var last = sh.getLastRow();
  if (last > 1) {
    var rows = sh.getRange(2, 1, last - 1, HEADERS.length).getValues();
    for (var i = 0; i < rows.length; i++) {
      if (rows[i][15] === r.attemptId) return { ok: true, repeat: true };      // already saved
      if (rollKey_(rows[i][2]) === r.rollKey && rows[i][13] === 'Locked') {
        if (!r.replacesOld) return { ok: false, error: 'Duplicate: this roll number already has a result in the sheet.' };
        sh.getRange(i + 2, 14).setValue('Replaced');                            // teacher allowed a new attempt
      }
    }
  }
  var start = new Date(r.startedAt), end = new Date(r.submittedAt), took = duration_(r.seconds);
  var row = [end, text_(r.name), text_(r.roll), text_(r['class']), text_(r.section), text_(r.school), start, end, took,
    r.totalMarks, r.marks, Number(r.percentage), r.examStatus, r.attemptStatus, r.receipt, r.attemptId];
  sh.getRange(last + 1, 1, 1, row.length).setValues([row]);
  SpreadsheetApp.flush();

  var formId = props.getProperty('FORM_ID');
  if (formId) {
    try { sendForm_(formId, r, start, end, took); }
    catch (err) { console.error('Form: ' + err); }   // the sheet row is already safe
  }
  return { ok: true };
}

function sendForm_(formId, r, start, end, took) {
  var tz = Session.getScriptTimeZone(), f = 'dd MMM yyyy, HH:mm:ss';
  var v = {
    'Student Name': r.name, 'Roll Number': r.roll, 'Class': r['class'], 'Section': r.section,
    'Examination Start Time': Utilities.formatDate(start, tz, f), 'Examination Submission Time': Utilities.formatDate(end, tz, f),
    'Total Time Taken': took, 'Total Marks': r.totalMarks, 'Obtained Marks': r.marks, 'Percentage': r.percentage,
    'Examination Status': r.examStatus, 'Attempt Status': r.attemptStatus
  };
  var resp = FormApp.openById(formId).createResponse();
  FormApp.openById(formId).getItems(FormApp.ItemType.TEXT).forEach(function (item) {
    var t = item.getTitle().trim();
    if (v[t] !== undefined) resp.withItemResponse(item.asTextItem().createResponse(String(v[t])));
  });
  resp.submit();
}

/** Same rule as the server: 7, 07 and 007 are one student. */
function rollKey_(v) { return String(v).replace(/\s/g, '').toUpperCase().replace(/(^|[^0-9])0+([0-9])/g, '$1$2'); }
/** Stops a typed name from being run as a formula. */
function text_(v) { v = String(v == null ? '' : v); return /^[=+\-@]/.test(v) ? "'" + v : v; }
function duration_(s) { var h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60); return (h ? h + ' h ' : '') + m + ' min ' + Math.round(s % 60) + ' s'; }
function out_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
