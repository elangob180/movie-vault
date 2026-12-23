import path from 'path';

// Modular Advanced Studio FFmpeg Routes: Crop, Rotate/Flip, Compress, GIF, Watermark, Burn-in Subtitles
export function registerStudioAdvancedRoutes(app, { ffmpeg, makeOutput, broadcastProgress }) {
  app.post('/api/editor/crop', (req, res) => {
    const { inputPath, width = 1280, height = 720, x = 0, y = 0 } = req.body;
    if (!inputPath) return res.status(400).json({ error: 'inputPath required' });
    const outputPath = makeOutput(inputPath, '_cropped', 'mp4');
    res.json({ success: true, message: 'Crop started in background.', output: outputPath });
    broadcastProgress({ type: 'studio', message: `✂️ Cropping ${path.basename(inputPath)} (${width}x${height})` });
    ffmpeg(inputPath).videoFilters(`crop=${Number(width)}:${Number(height)}:${Number(x)}:${Number(y)}`).output(outputPath)
      .on('end', () => broadcastProgress({ type: 'studio_done', message: `✅ Crop done → ${path.basename(outputPath)}` }))
      .on('error', e => broadcastProgress({ type: 'studio_error', message: e.message }))
      .run();
  });

  app.post('/api/editor/rotate', (req, res) => {
    const { inputPath, angle = 90, flip = 'none' } = req.body;
    if (!inputPath) return res.status(400).json({ error: 'inputPath required' });
    const filters = [];
    if (Number(angle) === 90) filters.push('transpose=1');
    else if (Number(angle) === 180) filters.push('transpose=1,transpose=1');
    else if (Number(angle) === 270) filters.push('transpose=2');
    if (flip === 'hflip') filters.push('hflip');
    else if (flip === 'vflip') filters.push('vflip');
    const outputPath = makeOutput(inputPath, `_rot${angle}`, 'mp4');
    res.json({ success: true, message: 'Rotate/Flip started.', output: outputPath });
    broadcastProgress({ type: 'studio', message: `🔄 Rotating ${path.basename(inputPath)} (${angle}° / ${flip})` });
    const cmd = ffmpeg(inputPath);
    if (filters.length) cmd.videoFilters(filters.join(','));
    cmd.output(outputPath)
      .on('end', () => broadcastProgress({ type: 'studio_done', message: `✅ Rotate/Flip done → ${path.basename(outputPath)}` }))
      .on('error', e => broadcastProgress({ type: 'studio_error', message: e.message }))
      .run();
  });

  app.post('/api/editor/compress', (req, res) => {
    const { inputPath, targetMb = 25 } = req.body;
    if (!inputPath) return res.status(400).json({ error: 'inputPath required' });
    const outputPath = makeOutput(inputPath, `_compressed_${targetMb}mb`, 'mp4');
    res.json({ success: true, message: `Compressing toward ~${targetMb}MB...`, output: outputPath });
    broadcastProgress({ type: 'studio', message: `🗜 Compressing ${path.basename(inputPath)} → ~${targetMb}MB` });
    ffmpeg.ffprobe(inputPath, (err, meta) => {
      const dur = Math.max(1, meta?.format?.duration || 60);
      const totalKbps = Math.max(200, Math.floor((Number(targetMb) * 8192) / dur));
      const videoKbps = Math.max(128, totalKbps - 128);
      ffmpeg(inputPath).videoBitrate(`${videoKbps}k`).audioBitrate('128k').output(outputPath)
        .on('end', () => broadcastProgress({ type: 'studio_done', message: `✅ Compressed → ${path.basename(outputPath)}` }))
        .on('error', e => broadcastProgress({ type: 'studio_error', message: e.message }))
        .run();
    });
  });

  app.post('/api/editor/gif', (req, res) => {
    const { inputPath, startSec = 0, durationSec = 5, fps = 12, width = 480 } = req.body;
    if (!inputPath) return res.status(400).json({ error: 'inputPath required' });
    const outputPath = makeOutput(inputPath, '_clip', 'gif');
    res.json({ success: true, message: 'GIF creation started.', output: outputPath });
    broadcastProgress({ type: 'studio', message: `🎞 Creating GIF from ${path.basename(inputPath)}` });
    ffmpeg(inputPath)
      .setStartTime(Number(startSec))
      .setDuration(Number(durationSec))
      .videoFilters(`fps=${Number(fps)},scale=${Number(width)}:-1:flags=lanczos`)
      .output(outputPath)
      .on('end', () => broadcastProgress({ type: 'studio_done', message: `✅ GIF saved → ${path.basename(outputPath)}` }))
      .on('error', e => broadcastProgress({ type: 'studio_error', message: e.message }))
      .run();
  });

  app.post('/api/editor/watermark', (req, res) => {
    const { inputPath, text = 'CineVault', position = 'bottom-right' } = req.body;
    if (!inputPath) return res.status(400).json({ error: 'inputPath required' });
    const safeTxt = String(text || 'CineVault').replace(/[:'\\]/g, '');
    const posMap = {
      'top-left': 'x=20:y=20',
      'top-right': 'x=w-tw-20:y=20',
      'bottom-left': 'x=20:y=h-th-20',
      'bottom-right': 'x=w-tw-20:y=h-th-20',
      'center': 'x=(w-tw)/2:y=(h-th)/2',
    };
    const coords = posMap[position] || posMap['bottom-right'];
    const outputPath = makeOutput(inputPath, '_watermarked', 'mp4');
    res.json({ success: true, message: 'Watermark started.', output: outputPath });
    broadcastProgress({ type: 'studio', message: `💧 Adding watermark "${safeTxt}" to ${path.basename(inputPath)}` });
    ffmpeg(inputPath)
      .videoFilters(`drawtext=text='${safeTxt}':fontcolor=white@0.85:fontsize=28:box=1:boxcolor=black@0.45:boxborderw=8:${coords}`)
      .output(outputPath)
      .on('end', () => broadcastProgress({ type: 'studio_done', message: `✅ Watermarked → ${path.basename(outputPath)}` }))
      .on('error', e => broadcastProgress({ type: 'studio_error', message: e.message }))
      .run();
  });

  app.post('/api/editor/burn-subtitles', (req, res) => {
    const { inputPath, srtPath } = req.body;
    if (!inputPath || !srtPath) return res.status(400).json({ error: 'inputPath and srtPath required' });
    const outputPath = makeOutput(inputPath, '_subbed', 'mp4');
    const escapedSrt = srtPath.replace(/\\/g, '/').replace(/:/g, '\\:');
    res.json({ success: true, message: 'Burning subtitles...', output: outputPath });
    broadcastProgress({ type: 'studio', message: `💬 Burning subtitles into ${path.basename(inputPath)}` });
    ffmpeg(inputPath)
      .videoFilters(`subtitles='${escapedSrt}'`)
      .output(outputPath)
      .on('end', () => broadcastProgress({ type: 'studio_done', message: `✅ Subtitled → ${path.basename(outputPath)}` }))
      .on('error', e => broadcastProgress({ type: 'studio_error', message: e.message }))
      .run();
  });
}
