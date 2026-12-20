import { Component, inject, InjectionToken, signal } from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { ReactiveFormsModule, FormControl, FormGroup, Validators } from '@angular/forms';
import { TuiButton } from '@taiga-ui/core/components/button';
import { TuiTextfield } from '@taiga-ui/core/components/textfield';
import { TuiSwitch } from '@taiga-ui/kit/components/switch';
import { TuiSelect } from '@taiga-ui/kit/components/select';
import { TuiIslandDirective } from '@taiga-ui/legacy/components/island';
import { openNative } from 'angular-nona-compat';

export const ChangePeriods = [
    { name: 'EVERY_HOUR', timestamp: 3600000, label: 'Каждый час' },
    { name: 'EVERY_3_HOURS', timestamp: 10800000, label: 'Каждые 3 часа' },
    { name: 'EVERY_DAY', timestamp: 86400000, label: 'Каждый день' },
    { name: 'EVERY_3_DAY', timestamp: 259200000, label: 'Каждые 3 дня' },
    { name: 'EVERY_WEEK', timestamp: 604800000, label: 'Каждую неделю' },
    { name: 'EVERY_2_WEEK', timestamp: 1209600000, label: 'Каждые 2 недели' },
    { name: 'EVERY_MONTH', timestamp: 2419200000, label: 'Каждый месяц' },
];
type Period = typeof ChangePeriods[number];
export type Configuration = { enabledCarousel: boolean; changeInterval: { name: string; timestamp: number } };
export interface ConfigurationApi { getConfig(): Promise<Configuration>; saveConfig(config: Configuration): Promise<Configuration> }
export const CONFIGURATION_API = new InjectionToken<ConfigurationApi>('Museum configuration');

@Component({
    selector: 'app-settings', standalone: true,
    imports: [TuiIslandDirective, ReactiveFormsModule, TuiButton, TuiSwitch, TuiTextfield, TuiSelect],
    templateUrl: './settings.component.html',
})
export class SettingsComponent {
    private readonly configurationApiService = inject(CONFIGURATION_API);
    readonly changeIntervals = ChangePeriods.map(period => period.label);
    readonly configurationGroup = new FormGroup({
        changeInterval: new FormControl(ChangePeriods[0].label, {nonNullable: true, validators: [Validators.required]}),
        enabledCarousel: new FormControl(false, {nonNullable: true}),
    });
    readonly status = signal('Загрузка настроек…');
    readonly saving = signal(true);
    constructor() { void this.loadConfiguration(); }
    private async loadConfiguration() {
        try {
            const config = await this.configurationApiService.getConfig();
            const interval = ChangePeriods.find(item => item.name === config.changeInterval.name);
            this.configurationGroup.patchValue({ enabledCarousel: config.enabledCarousel, changeInterval: (interval || ChangePeriods[0]).label });
            this.status.set('');
            this.saving.set(false);
        } catch (_) { this.status.set('Не удалось загрузить настройки. Перезапустите приложение.'); }
    }
    async saveConfiguration() {
        if (this.saving() || this.configurationGroup.invalid) return;
        const value = this.configurationGroup.getRawValue();
        const interval: Period | undefined = ChangePeriods.find(item => item.label === value.changeInterval);
        if (!interval) { this.status.set('Выберите интервал смены картины.'); return; }
        this.saving.set(true);
        try {
            await this.configurationApiService.saveConfig({enabledCarousel: value.enabledCarousel, changeInterval: {name: interval.name, timestamp: interval.timestamp}});
            this.status.set('Все настройки успешно сохранены. Приложение может быть закрыто.');
        } catch (_) { this.status.set('Настройки не сохранены. Пожалуйста, попробуйте ещё раз.'); }
        finally { this.saving.set(false); }
    }
}
export function openMuseum(gui: any, api: ConfigurationApi) {
    return openNative(gui, SettingsComponent, 'app-settings', {title: 'Museum', width: 580, height: 420}, renderer => [
        {provide: DOCUMENT, useValue: renderer.document}, {provide: CONFIGURATION_API, useValue: api},
    ]);
}
