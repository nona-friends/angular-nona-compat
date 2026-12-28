import { Component } from '@angular/core';
import { COMPOSITION_BUFFER_MODE, FormControl, FormGroup, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { NColumn, NInput, NRow, NText, openNative } from 'angular-nona-compat';
import { NInputValueAccessor } from 'angular-nona-compat/forms';

declare const process: {getBuiltinModule(name: 'nona:gui'): Parameters<typeof openNative>[0]};

@Component({
  selector: 'forms-app',
  standalone: true,
  imports: [FormsModule, ReactiveFormsModule, NColumn, NInput, NInputValueAccessor, NRow, NText],
  templateUrl: './app.html',
})
class FormsApp {
  readonly title = new FormControl('Draft', Validators.required);
  readonly notify = new FormControl(false, {nonNullable: true});
  readonly details = new FormGroup({title: this.title, notify: this.notify});
  readonly reviewer = new FormControl('Sam', {nonNullable: true, updateOn: 'blur'});
  alias = 'Guest';
  titleEdits = 0;
  aliasEdits = 0;
  submissions = 0;
  receipt = 'Saved 0';

  save() {
    if (!this.details.valid || this.title.disabled) return;
    const {title, notify} = this.details.getRawValue();
    this.receipt = ['Saved ' + ++this.submissions, title, this.reviewer.value, this.alias,
      notify ? 'on' : 'off'].join(' | ');
  }

  ngOnDestroy() { console.log('closed'); }
}

const ready = openNative(process.getBuiltinModule('nona:gui'), FormsApp, 'forms-app',
  {title: 'Angular forms', width: 800, height: 720},
  [{provide: COMPOSITION_BUFFER_MODE, useValue: false}]).then(app => {
    console.log('ready');
    return app;
  });
Object.assign(globalThis, {formsReady: ready});
