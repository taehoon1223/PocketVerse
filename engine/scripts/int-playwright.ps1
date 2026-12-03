param([string]$Node, [string]$TestFile)

Add-Type -TypeDefinition @'
using System.Runtime.InteropServices;
public class DisplayExecutionState {
    [DllImport("kernel32.dll")]
    public static extern uint SetThreadExecutionState(uint state);
}
'@

# Keep the 60 Hz display and system awake for this process only.
if ([DisplayExecutionState]::SetThreadExecutionState(2147483651) -eq 0) {
    throw 'Could not hold the Windows display awake'
}
try {
    & $Node 'node_modules/@playwright/test/cli.js' 'test' $TestFile
    $result = $LASTEXITCODE
} finally {
    [void][DisplayExecutionState]::SetThreadExecutionState(2147483648)
}
exit $result
