import { describe, expect, it } from 'vitest';
import { parseLibraryFolders, pickCrosshairExe } from '../electron/services/crosshair';
import { SettingsSchema } from '../electron/validation';

describe('Crosshair X', () => {
  it('reads Steam library folders', () => {
    const vdf = '"libraryfolders"\n{\n\t"0"\n\t{\n\t\t"path"\t\t"C:\\\\Program Files (x86)\\\\Steam"\n\t}\n\t"1"\n\t{\n\t\t"path"\t\t"D:\\\\SteamLibrary"\n\t}\n}';
    expect(parseLibraryFolders(vdf)).toEqual(['C:\\Program Files (x86)\\Steam', 'D:\\SteamLibrary']);
  });
  it('picks the app, never an uninstaller or helper', () => {
    expect(pickCrosshairExe(['unins000.exe', 'CrashHandler.exe', 'CrosshairX.exe', 'readme.txt'])).toBe('CrosshairX.exe');
    expect(pickCrosshairExe(['Crosshair X.exe'])).toBe('Crosshair X.exe');
    expect(pickCrosshairExe(['unins000.exe'])).toBeNull();
  });
  it('the page can switch auto-start but can never set which program runs', () => {
    expect(SettingsSchema.parse({ crosshairAuto: true }).crosshairAuto).toBe(true);
    expect(() => SettingsSchema.parse({ crosshairPath: 'C:\\evil.exe' })).toThrow();
  });
});
