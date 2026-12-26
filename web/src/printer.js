import { Capacitor, registerPlugin } from '@capacitor/core';
import { h, openDialog, store, toast } from './dom.js';
import { isApp } from './net.js';
import { receiptBytes } from './receipt.js';

const Printer = Capacitor.isPluginAvailable('Printer') ? registerPlugin('Printer') : null;
const canBluetooth = !!Printer || (!isApp && !!navigator.bluetooth);

// Bluetooth Low Energy services that receipt printers of different makers use for their data
const SERVICES = [0x18f0, 0xff00, 0xffe0, 0xfff0, 0xae30, '49535343-fe7d-4ae5-8fa9-9fafd205e455', 'e7810a71-73ae-499d-8c15-faa9aef0c3f2'];
let device = null; // a browser has to ask again after the page was closed

async function sendFromBrowser(bytes) {
  device ??= await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: SERVICES });
  try {
    const server = await device.gatt.connect();
    let port = null;
    for (const service of await server.getPrimaryServices()) {
      port ??= (await service.getCharacteristics()).find((c) => c.properties.writeWithoutResponse || c.properties.write);
    }
    if (!port) throw new Error('No place to print to on this device');
    // Small pieces with pauses: these printers lose data that arrives faster than they print.
    for (let i = 0; i < bytes.length; i += 128) {
      const part = bytes.slice(i, i + 128);
      if (port.properties.writeWithoutResponse) {
        await port.writeValueWithoutResponse(part);
        await new Promise((r) => setTimeout(r, 18));
      } else await port.writeValueWithResponse(part);
    }
    await new Promise((r) => setTimeout(r, 800));
  } catch (err) {
    device.gatt.disconnect();
    device = null;
    throw err;
  }
  device.gatt.disconnect();
}

/** The app prints to a printer that is paired with the phone. Resolves to it, or null if none was chosen. */
async function choosePrinter() {
  const { state } = await Printer.allow();
  if (state !== 'granted') {
    toast('Allow “Nearby devices” for BR Guard in the phone’s settings to print.', 'bad', 7000);
    return null;
  }
  const { on, devices } = await Printer.list();
  return new Promise((resolve) => {
    let chosen = null;
    const dialog = openDialog((close) => [
      h('h2', {}, 'Choose the printer'),
      h('p.hint', {}, !on ? 'Bluetooth is off. Turn it on, then try again.' : devices.length ? 'These devices are paired with your phone.' : 'No device is paired yet. Turn the printer on and pair it in the phone’s Bluetooth settings. The code is often 0000 or 1234.'),
      h('div.stack', {}, ...devices.map((d) => h('button', { onclick: () => { chosen = d; close(); } }, d.name)),
        h('button.quiet', { onclick: () => { Printer.openSettings(); close(); } }, 'Bluetooth settings'),
        h('button.quiet', { onclick: close }, 'Cancel')),
    ], 'sheet');
    dialog.addEventListener('close', () => {
      if (chosen) store.set('printer', chosen);
      resolve(chosen);
    });
  });
}

/** Prints a drawn ticket. Resolves to true once it was sent. */
export async function printReceipt(canvas) {
  try {
    if (Printer) {
      const printer = store.get('printer') ?? (await choosePrinter());
      if (!printer) return false;
      let data = '';
      for (const byte of receiptBytes(canvas)) data += String.fromCharCode(byte);
      await Printer.print({ address: printer.address, data: btoa(data) });
    } else await sendFromBrowser(receiptBytes(canvas));
    toast('Sent to the printer');
    return true;
  } catch (err) {
    if (err?.name === 'NotFoundError') return false; // closed the browser's list
    console.error(err);
    toast('The printer did not answer. Is it on, near and not connected to another device?', 'bad', 7000);
    return false;
  }
}

/** Prints through the computer's own print window, for printers installed there. */
async function printPage(canvas) {
  const picture = h('img.print-only', { src: canvas.toDataURL(), alt: '' });
  // 384 dots are 48 mm; the page is exactly as long as the ticket.
  const page = h('style', {}, `@page { size: 58mm ${Math.ceil(canvas.height / 8) + 2}mm; margin: 0; }`);
  document.body.append(picture, page);
  await picture.decode();
  addEventListener('afterprint', () => { picture.remove(); page.remove(); }, { once: true });
  print();
}

/** Buttons that fit this device. */
export function printButtons(getCanvas) {
  const run = (fn) => async (e) => {
    const button = e.currentTarget;
    button.disabled = true;
    await fn(await getCanvas());
    button.disabled = false;
  };
  return [
    canBluetooth ? h('button.primary', { onclick: run(printReceipt) }, 'Print on Bluetooth printer') : null,
    Printer && store.get('printer') ? h('button.quiet', { onclick: (e) => { store.set('printer', null); toast('You choose the printer again when you print.'); e.currentTarget.remove(); } }, `Forget ${store.get('printer').name}`) : null,
    isApp ? null : h(`button${canBluetooth ? '' : '.primary'}`, { onclick: run(printPage) }, canBluetooth ? 'Print another way' : 'Print'),
    !isApp && !canBluetooth ? h('p.hint', {}, 'This browser cannot reach Bluetooth printers. Use the Android app, or Chrome on Android or a computer.') : null,
  ];
}
