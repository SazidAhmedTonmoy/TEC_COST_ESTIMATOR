"""HTTP entry points for linked and standalone takeoffs."""
import re

from . import takeoffs
from .accounts import AccessError
from .takeoff_import import parse_workbook, words


def route(handler, path, import_slots):
    match = re.fullmatch(r'/api/(projects/(\d+)/takeoff|takeoff/drafts/(\d+))(?:/(import|generate|measurement|attach|rule-preview|rules))?',path)
    if not match and path not in ('/api/takeoff/directory','/api/takeoff/drafts','/api/takeoff/rules'):
        return False
    method = handler.command
    if path == '/api/takeoff/directory' and method=='GET':
        with handler._read_connection() as conn:
            result = dict(takeoffs=takeoffs.directory(conn,handler.user))
    elif path == '/api/takeoff/drafts' and method=='GET':
        with handler._read_connection() as conn:
            result = dict(drafts=takeoffs.draft_list(conn,handler.user))
    elif path == '/api/takeoff/drafts' and method=='POST':
        payload=handler._json_body()
        with handler._write_connection() as conn:
            result=dict(id=takeoffs.new_draft(conn,handler.user,payload.get('name')))
    elif path == '/api/takeoff/rules' and method=='POST':
        payload=handler._json_body()
        with handler._write_connection() as conn:
            result=dict(id=takeoffs.save_rule(conn,payload))
    elif match:
        pid, draft, action = match[2],match[3],match[4]
        key = int(pid or draft)
        kind = 'project' if pid else 'draft'
        if not action and method=='GET':
            with handler._read_connection() as conn:
                ctx=takeoffs.context(conn,handler.user,kind,key)
                result=takeoffs.preview(conn,ctx)
        elif not action and pid and method=='POST':
            handler._json_body()
            with handler._write_connection() as conn:
                ctx=takeoffs.context(conn,handler.user,kind,key,edit=True,create=True)
                result=dict(project_id=key,space=ctx['space'])
        elif not action and method=='DELETE':
            payload=handler._json_body()
            with handler._write_connection() as conn:
                ctx=takeoffs.context(conn,handler.user,kind,key,edit=True)
                takeoffs.delete_takeoff(conn,ctx,payload)
                if pid:
                    handler._audit(conn,key,'Deleted takeoff',ctx['name'])
                result={}
        elif method=='POST' and action=='rule-preview':
            payload=handler._json_body()
            with handler._read_connection() as conn:
                ctx=takeoffs.context(conn,handler.user,kind,key,edit=True)
                takeoffs.check_space(ctx,payload.get('space',ctx['space']))
                result=takeoffs.preview_rule(conn,ctx,payload)
        elif method=='POST' and action=='import':
            if not import_slots.acquire(blocking=False):
                raise AccessError(429,'Other imports are running. Try the upload again shortly.')
            try:
                with handler._read_connection() as conn:
                    source=takeoffs.context(conn,handler.user,kind,key,edit=True)
                    takeoffs.check_space(source,handler.headers.get('X-Takeoff-Space',source['space']))
                books=[parse_workbook(name,data) for name,data in handler._multipart_files('files',4)]
                if len({words(b['label']) for b in books})!=len(books):
                    raise ValueError('Two selected files have the same list name. Import one revision per list.')
                with handler._write_connection() as conn:
                    ctx=takeoffs.context(conn,handler.user,kind,key,edit=True)
                    takeoffs.check_space(ctx,source['space'])
                    result=takeoffs.import_files(conn,ctx,books,handler.headers.get('X-Takeoff-File-Version'))
                    if pid and result['imported']:
                        handler._audit(conn,key,'Imported takeoff workbooks',', '.join(b['filename'] for b in books))
            finally:
                import_slots.release()
        elif method=='POST' and (action in ('measurement','rules') or action=='attach' and draft or action=='generate' and pid):
            payload=handler._json_body()
            with handler._write_connection() as conn:
                ctx=takeoffs.context(conn,handler.user,kind,key,edit=True)
                takeoffs.check_space(ctx,payload.get('space',ctx['space']))
                if action=='rules':
                    result=dict(id=takeoffs.save_rule(conn,payload))
                elif action=='measurement':
                    takeoffs.correct_measurement(conn,ctx,payload)
                    result={}
                elif action=='attach':
                    linked=takeoffs.attach(conn,handler.user,key,payload)
                    handler._audit(conn,linked,'Linked standalone takeoff',ctx['name'])
                    result=dict(project_id=linked,space=takeoffs.context(conn,handler.user,'project',linked)['space'])
                else:
                    result=takeoffs.generate(conn,ctx,payload)
                    if result['generated'] or result['allowances_added']:
                        handler._audit(conn,key,'Generated estimate from takeoff',
                            f"{result['generated']} source rows, {result['lines_added']} new items, {result['allowances_added']} allowances")
        else:
            raise AccessError(404,'Takeoff action not found.')
    else:
        raise AccessError(404,'Takeoff action not found.')
    handler._send_json({'success':True,**result})
    return True
