const path = require('path');
const fs = require('fs');
const { bundle } = require('@remotion/bundler');
const { renderMedia, selectComposition } = require('@remotion/renderer');

/**
 * Render Engine for Motion Studio
 */
class RenderEngine {
  constructor(options = {}) {
    this.outputDir = options.outputDir || path.join(__dirname, '..', 'out');
    if (!fs.existsSync(this.outputDir)) {
      fs.mkdirSync(this.outputDir, { recursive: true });
    }
  }

  /**
   * Bundles the Remotion project entry point
   */
  async bundleProject(entryPointPath, onProgress) {
    if (onProgress) onProgress({ status: 'bundling', message: 'Membuat webpack bundle...' });
    
    const bundleLocation = await bundle({
      entryPoint: entryPointPath,
      webpackOverride: (config) => {
        return {
          ...config,
          resolve: {
            ...config.resolve,
            extensions: ['.ts', '.tsx', '.js', '.jsx', '.json'],
          },
        };
      },
    });

    return bundleLocation;
  }

  /**
   * Detects compositions in the bundle
   */
  async getCompositions(entryPointPath) {
    const bundleLocation = await this.bundleProject(entryPointPath);
    const comps = await selectComposition({
      serveUrl: bundleLocation,
      id: '', // Empty triggers scanning or returns comps
    }).catch(err => {
      // selectComposition without ID might throw, but we can query comps
      return null;
    });
    return { bundleLocation, comps };
  }

  /**
   * Render a specific composition to MP4
   */
  async render({
    bundleLocation,
    compositionId,
    outputFilename,
    crf = 18,
    scale = 1,
    concurrency = null,
    inputProps = {},
    onProgress,
  }) {
    const composition = await selectComposition({
      serveUrl: bundleLocation,
      id: compositionId,
      inputProps,
    });

    const finalName = outputFilename.endsWith('.mp4') ? outputFilename : `${outputFilename}.mp4`;
    const outputPath = path.join(this.outputDir, finalName);

    if (onProgress) {
      onProgress({
        status: 'rendering',
        message: `Memulai render ${compositionId} (${composition.durationInFrames} frames)...`,
        totalFrames: composition.durationInFrames,
      });
    }

    await renderMedia({
      composition,
      serveUrl: bundleLocation,
      codec: 'h264',
      outputLocation: outputPath,
      crf,
      scale,
      concurrency,
      inputProps,
      onProgress: ({ renderedFrames, encodedFrames }) => {
        const progress = Math.round((renderedFrames / composition.durationInFrames) * 100);
        if (onProgress) {
          onProgress({
            status: 'rendering',
            progress,
            renderedFrames,
            totalFrames: composition.durationInFrames,
            encodedFrames,
          });
        }
      },
    });

    if (onProgress) {
      onProgress({
        status: 'completed',
        message: `Selesai! Disimpan ke: ${outputPath}`,
        outputPath,
        filename: finalName,
      });
    }

    return { outputPath, filename: finalName };
  }
}

module.exports = RenderEngine;
