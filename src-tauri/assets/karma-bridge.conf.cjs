const path = require('path');

// Cobertura (Dev Brook): com DEVBROOK_COVERAGE_DIR definido, o karma-coverage do
// projeto grava um lcov nessa pasta. Sem o pacote instalado, os testes rodam igual.
function coverageSetup(projectRoot) {
  const dir = process.env.DEVBROOK_COVERAGE_DIR;
  if (!dir) return null;
  try {
    return {
      plugin: require(path.join(projectRoot, 'node_modules/karma-coverage')),
      dir,
    };
  } catch (error) {
    console.error('DEVBROOK_COVERAGE_MISSING karma-coverage não encontrado: ' + error.message);
    return null;
  }
}

module.exports = function (config) {
  const projectRoot = process.cwd();
  const coverage = coverageSetup(projectRoot);
  
  config.set({
    frameworks: ['jasmine', '@angular-devkit/build-angular'],
    
    plugins: [
      require(path.join(projectRoot, 'node_modules/karma-jasmine')),
      require(path.join(projectRoot, 'node_modules/karma-chrome-launcher')),
      require(path.join(projectRoot, 'node_modules/@angular-devkit/build-angular/plugins/karma')),
      {
        'reporter:bridge': ['type', function(baseReporterDecorator) {
          baseReporterDecorator(this);

          // 1. Captura logs do navegador (erros do Jasmine, console.logs, etc)
          this.onBrowserLog = function(browser, log, type) {
            console.error(log); // Envia para o stderr que o Rust está lendo
          };

          this.onSpecComplete = function(browser, result) {
            const duration = result.time || 0;

            let filePath = 'unknown';

            // 🔥 pega direto do browser global
            if (browser && browser.lastResult && browser.lastResult.lastSpecFile) {
              filePath = browser.lastResult.lastSpecFile;
            }

            // fallback via log (FAIL)
            if (filePath === 'unknown' && result.log) {
              const stack = result.log.join('\n');
              const match = stack.match(/(src\/.*\.spec\.ts)/);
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
      },
      ...(coverage ? [coverage.plugin] : [])
    ],

    reporters: coverage ? ['bridge', 'coverage'] : ['bridge'],
    ...(coverage ? {
      coverageReporter: {
        dir: coverage.dir,
        subdir: '.',
        reporters: [{ type: 'lcovonly', file: 'lcov.info' }]
      }
    } : {}),
    browsers: ['ChromeHeadless'],
    singleRun: true,
    
    webpack: {
      module: {
        rules: [
          {
            test: /\.spec\.ts$/,
            use: [
              {
                loader: path.resolve(__dirname, './karma-spec-path-loader.js')
              }
            ]
          }
        ]
      }
    },
    logLevel: config.LOG_INFO, 
    
    client: {
      jasmine: {
        random: process.env.GIT_RIVER_TEST_RANDOM === 'true'
      },
      clearContext: false,
      // Garante que o log do console do browser seja repassado para o terminal
      captureConsole: true 
    }
  });
};