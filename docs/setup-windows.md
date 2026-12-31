# Set up on Windows

Tested on Windows 11 with Node 24. Downloads about 510 MB.

1. Install LLVM 20.1.8. Windows asks for permission.

   ```powershell
   winget install --id LLVM.LLVM --exact --version 20.1.8
   ```

2. Download Blood's installer, read it, then run it. It needs no admin rights.

   ```powershell
   curl.exe -fsSLO https://raw.githubusercontent.com/anomalyco/blood/v0.0.28/tools/install/install.ps1
   ```

   ```powershell
   powershell -ExecutionPolicy Bypass -File install.ps1 -Version 0.0.28 -ExpectedSha256 096ab95093b94792736121437f43f5eed7a240d14030196c126db79dd1f6aa0b
   ```

3. Tell Blood where LLVM is, and limit its cache to 3 GB.

   ```powershell
   [Environment]::SetEnvironmentVariable('BLOOD_CC','C:\Program Files\LLVM\bin\clang.exe','User')
   ```

   ```powershell
   [Environment]::SetEnvironmentVariable('BLOOD_WASM_LD','C:\Program Files\LLVM\bin\wasm-ld.exe','User')
   ```

   ```powershell
   [Environment]::SetEnvironmentVariable('BLOOD_CACHE_MAX_GB','3','User')
   ```

4. Open a new terminal in the project and check everything.

   ```powershell
   npm ci
   ```

   ```powershell
   npm run check
   ```

Blood tests run with `--engine vm`. The default engine needs Visual Studio Build Tools, which this project does not otherwise use.
