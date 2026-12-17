/* Mini lector y escritor ZIP (STORE + DEFLATE) 100% navegador usando DecompressionStream / CompressionStream.
   Cero dependencias externas: ideal para leer y modificar archivos .xlsx (OOXML) conservando estilos, fórmulas e imágenes. */
(function () {
  'use strict';

  var CRC_TABLE = (function () {
    var t = new Uint32Array(256);
    for (var i = 0; i < 256; i++) {
      var c = i;
      for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      t[i] = c >>> 0;
    }
    return t;
  })();

  function crc32(u8) {
    var crc = 0xFFFFFFFF;
    for (var i = 0; i < u8.length; i++) crc = CRC_TABLE[(crc ^ u8[i]) & 0xFF] ^ (crc >>> 8);
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }

  async function streamTransform(u8, stream) {
    var writer = stream.writable.getWriter();
    writer.write(u8);
    writer.close();
    var reader = stream.readable.getReader();
    var chunks = [], total = 0;
    while (true) {
      var step = await reader.read();
      if (step.done) break;
      chunks.push(step.value);
      total += step.value.length;
    }
    var out = new Uint8Array(total), offset = 0;
    for (var i = 0; i < chunks.length; i++) {
      out.set(chunks[i], offset);
      offset += chunks[i].length;
    }
    return out;
  }

  async function inflateRaw(u8) {
    return streamTransform(u8, new DecompressionStream('deflate-raw'));
  }

  async function deflateRaw(u8) {
    return streamTransform(u8, new CompressionStream('deflate-raw'));
  }

  var decUtf8 = new TextDecoder('utf-8');
  var encUtf8 = new TextEncoder();

  async function unzipBuffer(buffer) {
    var bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    var view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

    var eocd = -1;
    var minPos = Math.max(0, bytes.length - 65557);
    for (var i = bytes.length - 22; i >= minPos; i--) {
      if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('El archivo no es un paquete .xlsx (ZIP) válido.');

    var totalEntries = view.getUint16(eocd + 10, true);
    var cdOffset = view.getUint32(eocd + 16, true);
    var files = new Map();
    var order = [];
    var ptr = cdOffset;

    for (var idx = 0; idx < totalEntries; idx++) {
      if (ptr + 46 > bytes.length || view.getUint32(ptr, true) !== 0x02014b50) {
        throw new Error('Directorio central del Excel dañado.');
      }
      var flags = view.getUint16(ptr + 8, true);
      if (flags & 1) throw new Error('El Excel está protegido con contraseña.');
      var method = view.getUint16(ptr + 10, true);
      var compSize = view.getUint32(ptr + 20, true);
      var uncompSize = view.getUint32(ptr + 24, true);
      var nameLen = view.getUint16(ptr + 28, true);
      var extraLen = view.getUint16(ptr + 30, true);
      var commentLen = view.getUint16(ptr + 32, true);
      var localOffset = view.getUint32(ptr + 42, true);

      var name = decUtf8.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen));
      ptr += 46 + nameLen + extraLen + commentLen;

      if (name.endsWith('/')) continue;

      if (localOffset + 30 > bytes.length || view.getUint32(localOffset, true) !== 0x04034b50) {
        throw new Error('Entrada local dañada en el Excel: ' + name);
      }
      var lNameLen = view.getUint16(localOffset + 26, true);
      var lExtraLen = view.getUint16(localOffset + 28, true);
      var dataStart = localOffset + 30 + lNameLen + lExtraLen;
      var compSlice = bytes.subarray(dataStart, dataStart + compSize);

      var data;
      if (method === 0) {
        data = new Uint8Array(compSlice);
      } else if (method === 8) {
        data = await inflateRaw(compSlice);
      } else {
        throw new Error('Método de compresión ZIP no soportado (' + method + ') en ' + name);
      }
      if (uncompSize > 0 && data.length !== uncompSize && method === 0) {
        throw new Error('Tamaño inconsistente en ' + name);
      }
      files.set(name, data);
      order.push(name);
    }

    return {
      files: files,
      order: order,
      getText: function (path) {
        var u = files.get(path);
        return u ? decUtf8.decode(u) : null;
      },
      setText: function (path, str) {
        if (!files.has(path)) order.push(path);
        files.set(path, encUtf8.encode(str));
      },
      setBytes: function (path, u8) {
        if (!files.has(path)) order.push(path);
        files.set(path, u8 instanceof Uint8Array ? u8 : new Uint8Array(u8));
      },
      remove: function (path) {
        files.delete(path);
      }
    };
  }

  async function zipEntries(filesMap, preferredOrder) {
    var names = [];
    var seen = new Set();
    if (Array.isArray(preferredOrder)) {
      preferredOrder.forEach(function (n) {
        if (filesMap.has(n) && !seen.has(n)) { names.push(n); seen.add(n); }
      });
    }
    filesMap.forEach(function (_val, n) {
      if (!seen.has(n)) { names.push(n); seen.add(n); }
    });

    var localParts = [];
    var centralParts = [];
    var offset = 0;

    for (var i = 0; i < names.length; i++) {
      var name = names[i];
      var raw = filesMap.get(name);
      if (!(raw instanceof Uint8Array)) raw = new Uint8Array(raw);
      var nameBytes = encUtf8.encode(name);
      var crc = crc32(raw);

      var alreadyCompressed = /\.(jpe?g|png|webp|gif)$/i.test(name);
      var method = alreadyCompressed || raw.length < 128 ? 0 : 8;
      var comp = method === 8 ? await deflateRaw(raw) : raw;
      if (method === 8 && comp.length >= raw.length) {
        method = 0;
        comp = raw;
      }

      // Local File Header (30 bytes + name)
      var lh = new Uint8Array(30 + nameBytes.length);
      var lv = new DataView(lh.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);          // version needed
      lv.setUint16(6, 0x0800, true);      // UTF-8 flag
      lv.setUint16(8, method, true);
      lv.setUint16(10, 0, true);          // mod time
      lv.setUint16(12, 0x21, true);       // mod date
      lv.setUint32(14, crc, true);
      lv.setUint32(18, comp.length, true);
      lv.setUint32(22, raw.length, true);
      lv.setUint16(26, nameBytes.length, true);
      lv.setUint16(28, 0, true);
      lh.set(nameBytes, 30);

      // Central Directory Header (46 bytes + name)
      var ch = new Uint8Array(46 + nameBytes.length);
      var cv = new DataView(ch.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);          // version made by
      cv.setUint16(6, 20, true);          // version needed
      cv.setUint16(8, 0x0800, true);      // UTF-8 flag
      cv.setUint16(10, method, true);
      cv.setUint16(12, 0, true);
      cv.setUint16(14, 0x21, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, comp.length, true);
      cv.setUint32(24, raw.length, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint16(30, 0, true);
      cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true);
      cv.setUint16(36, 0, true);
      cv.setUint32(38, 0, true);
      cv.setUint32(42, offset, true);
      ch.set(nameBytes, 46);

      localParts.push(lh, comp);
      centralParts.push(ch);
      offset += lh.length + comp.length;
    }

    var cdSize = centralParts.reduce(function (a, b) { return a + b.length; }, 0);
    var eocd = new Uint8Array(22);
    var ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, names.length, true);
    ev.setUint16(10, names.length, true);
    ev.setUint32(12, cdSize, true);
    ev.setUint32(16, offset, true);
    ev.setUint16(20, 0, true);

    var totalLen = offset + cdSize + 22;
    var out = new Uint8Array(totalLen);
    var pos = 0;
    for (var p = 0; p < localParts.length; p++) { out.set(localParts[p], pos); pos += localParts[p].length; }
    for (var c = 0; c < centralParts.length; c++) { out.set(centralParts[c], pos); pos += centralParts[c].length; }
    out.set(eocd, pos);
    return out;
  }

  window.MiniZip = { unzip: unzipBuffer, zip: zipEntries };
})();
