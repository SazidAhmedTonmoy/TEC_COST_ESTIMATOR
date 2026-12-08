"""HTTP entry points for linked and standalone takeoffs."""
import re

from . import takeoffs
from .accounts import AccessError
from .takeoff_import import parse_workbook, words
from .workspace import record_activity


def route(handler, path, import_slots):
    match = re.fullmatch(r'/api/(projects/(\d+)/takeoff|takeoff/drafts/(\d+))(?:/(import|generate|description|measurement|mapping-choice|attach|rule-preview|rules|rules/\d+|workbooks/\d+(?:/replace)?))?',path)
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
        workbook = re.fullmatch(r'workbooks/(\d+)(/replace)?',action or '')
        rule = re.fullmatch(r'rules/(\d+)',action or '')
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
                    record_activity(conn,key,handler.user,'Deleted takeoff',ctx['name'],touch=False)
                result={}
        elif method=='DELETE' and (rule or workbook and not workbook[2]):
            payload=handler._json_body()
            with handler._write_connection() as conn:
                ctx=takeoffs.context(conn,handler.user,kind,key,edit=True)
                takeoffs.check_space(ctx,payload.get('space'))
                if rule:
                    takeoffs.delete_rule(conn,int(rule[1]),payload)
                else:
                    takeoffs.delete_workbook(conn,ctx,int(workbook[1]),payload)
                result={}
        elif method=='POST' and action=='rule-preview':
            payload=handler._json_body()
            with handler._read_connection() as conn:
                ctx=takeoffs.context(conn,handler.user,kind,key,edit=True)
                takeoffs.check_space(ctx,payload.get('space',ctx['space']))
                result=takeoffs.preview_rule(conn,ctx,payload)
        elif method=='POST' and (action=='import' or workbook and workbook[2]):
            if not import_slots.acquire(blocking=False):
                raise AccessError(429,'Other imports are running. Try the upload again shortly.')
            try:
                with handler._read_connection() as conn:
                    source=takeoffs.context(conn,handler.user,kind,key,edit=True)
                    expected_space = handler.headers.get('X-Takeoff-Space',None if workbook else source['space'])
                    takeoffs.check_space(source,expected_space)
                books=[parse_workbook(name,data) for name,data in handler._multipart_files('files',1 if workbook else 4)]
                if len({words(b['label']) for b in books})!=len(books):
                    raise ValueError('Two selected files have the same list name. Import one revision per list.')
                with handler._write_connection() as conn:
                    ctx=takeoffs.context(conn,handler.user,kind,key,edit=True)
                    takeoffs.check_space(ctx,source['space'])
                    result=takeoffs.import_files(conn,ctx,books,handler.headers.get('X-Takeoff-File-Version'),
                                                int(workbook[1]) if workbook else None)
                    if pid and result['imported']:
                        action_name = 'Replaced takeoff workbook' if workbook else 'Imported takeoff workbooks'
                        record_activity(conn,key,handler.user,action_name,', '.join(b['filename'] for b in books),
                                        touch=bool(result['updated_lines']))
            finally:
                import_slots.release()
        elif method=='POST' and (action in ('description','measurement','mapping-choice','rules') or action=='attach' and draft or action=='generate' and pid):
            payload=handler._json_body()
            with handler._write_connection() as conn:
                ctx=takeoffs.context(conn,handler.user,kind,key,edit=True)
                takeoffs.check_space(ctx,payload.get('space',ctx['space']))
                if action=='rules':
                    result=dict(id=takeoffs.save_rule(conn,payload))
                elif action=='mapping-choice':
                    takeoffs.choose_row_mapping(conn,ctx,payload)
                    result={}
                elif action=='description':
                    takeoffs.edit_description(conn,ctx,payload)
                    result={}
                elif action=='measurement':
                    result=takeoffs.correct_measurement(conn,ctx,payload)
                    if pid and result['updated_line']:
                        handler._audit(conn,key,'Updated estimate quantity from takeoff',f"Takeoff item {payload['id']}")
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
