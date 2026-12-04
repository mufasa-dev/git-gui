const path = require('path');

// Cobertura (Dev Brook): ver karma-bridge.conf.cjs.
function coveragePlugin() {
  if (!process.env.DEVBROOK_COVERAGE_DIR) return null;
  try {
    require.resolve('karma-coverage', { paths: [process.cwd()] });
    return 'karma-coverage';
  } catch (error) {
    try {
      require.resolve('karma-coverage-istanbul-reporter', { paths: [process.cwd()] });
      return 'karma-coverage-istanbul-reporter';
    } catch (_) {
      console.error('DEVBROOK_COVERAGE_MISSING karma-coverage não encontrado');
      return null;
    }
  }
}

module.exports = function (config) {
  const coverage = coveragePlugin();
  const coverageDir = process.env.DEVBROOK_COVERAGE_DIR;
  config.set({
    basePath: '',
    frameworks: ['jasmine', '@angular-devkit/build-angular'],
    plugins: [
      require('karma-jasmine'),
      require('karma-chrome-launcher'),
      require('@angular-devkit/build-angular/plugins/karma')
    ],
    // Injetamos o reporter diretamente no array de plugins para versões antigas
    reporters: ['progress', 'trident-reporter'],
    
    // Custom Reporter para o Trident
    customLaunchers: {
      ChromeHeadlessCI: {
        base: 'ChromeHeadless',
        flags: ['--no-sandbox']
      }
    },

    // Definimos o reporter customizado de forma compatível
    plugins: [
      'karma-jasmine',
      'karma-chrome-launcher',
      '@angular-devkit/build-angular/plugins/karma',
      ...(coverage ? [coverage] : []),
      {
        'reporter:trident-reporter': ['type', function(baseReporterDecorator) {
          baseReporterDecorator(this);

          this.onBrowserLog = function(browser, log) {
            console.error(log);
          };

          this.onSpecComplete = function(browser, result) {
            const duration = result.time || 0;
            
            // Em versões antigas o filePath é mais difícil de pegar, 
            // usamos o fallback do stack trace por padrão
            let filePath = 'unknown';
            if (result.log && result.log.length > 0) {
              const match = result.log[0].match(/(src\/.*\.spec\.ts|src\/.*\.spec\.js)/);
              filePath = match ? match[1] : 'unknown';
            }

            console.error(`SPEC_RESULT|${JSON.stringify({
              id: result.id,
              suite: result.suite,
              description: result.description,
              success: result.success,
              time: duration,
              filePath,
              log: result.log
            })}`);
          };
        }]
      }
    ],

    ...(coverage === 'karma-coverage' ? {
      reporters: ['progress', 'trident-reporter', 'coverage'],
      coverageReporter: { dir: coverageDir, subdir: '.', reporters: [{ type: 'lcovonly', file: 'lcov.info' }] }
    } : {}),
    ...(coverage === 'karma-coverage-istanbul-reporter' ? {
      reporters: ['progress', 'trident-reporter', 'coverage-istanbul'],
      coverageIstanbulReporter: { dir: coverageDir, reports: ['lcovonly'], fixWebpackSourcePaths: true }
    } : {}),
    browsers: ['ChromeHeadless'],
    singleRun: true,
    restartOnFileChange: false,
    logLevel: config.LOG_INFO,
    client: {
      jasmine: { random: process.env.GIT_RIVER_TEST_RANDOM === 'true' },
      clearContext: false,
      captureConsole: true
    }
  });
};